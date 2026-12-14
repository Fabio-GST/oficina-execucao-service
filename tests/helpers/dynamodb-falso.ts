import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb'

type Item = Record<string, any>
const id = (chave: Item) => `${chave.pk}|${chave.sk}`
const comparar = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * Dublê do cliente de documentos do DynamoDB: interpreta os comandos que o
 * `ArmazemDynamoDb` emite (Get, BatchGet, Query, TransactWrite) sobre um mapa
 * em memória, com as mesmas regras do serviço que interessam ao adaptador —
 * paginação, chaves não processadas, condições e cancelamento da transação.
 */
export class DynamoDbFalso implements Pick<DynamoDBDocumentClient, 'send'> {
  readonly itens = new Map<string, Item>()
  readonly comandos: { nome: string; entrada: Item }[] = []
  /** Tamanho da página de Query e do lote devolvido por BatchGet. */
  pagina = 2
  /** Erro a lançar no próximo comando (uma vez). */
  proximoErro: Error | null = null

  send: any = async (comando: { constructor: { name: string }; input: Item }) => {
    const nome = comando.constructor.name
    const entrada = comando.input
    this.comandos.push({ nome, entrada })
    if (this.proximoErro) {
      const erro = this.proximoErro
      this.proximoErro = null
      throw erro
    }

    switch (nome) {
      case 'GetCommand':
        return { Item: this.copia(this.itens.get(id(entrada.Key))) }
      case 'BatchGetCommand':
        return this.lote(entrada)
      case 'QueryCommand':
        return this.consulta(entrada)
      case 'TransactWriteCommand':
        return this.transacao(entrada)
      default:
        throw new Error(`Comando não suportado pelo dublê: ${nome}`)
    }
  }

  private copia(item: Item | undefined) {
    return item ? structuredClone(item) : undefined
  }

  private lote(entrada: Item) {
    const [tabela] = Object.keys(entrada.RequestItems)
    const chaves: Item[] = entrada.RequestItems[tabela].Keys
    const atendidas = chaves.slice(0, this.pagina)
    const restantes = chaves.slice(this.pagina)
    return {
      Responses: {
        [tabela]: atendidas.map((c) => this.copia(this.itens.get(id(c)))).filter(Boolean),
      },
      UnprocessedKeys: restantes.length > 0 ? { [tabela]: { Keys: restantes } } : {},
    }
  }

  private consulta(entrada: Item) {
    const valores = entrada.ExpressionAttributeValues
    const noIndice = entrada.IndexName !== undefined
    const [atributoPk, atributoSk] = noIndice ? ['gsi1pk', 'gsi1sk'] : ['pk', 'sk']
    let encontrados = [...this.itens.values()]
      .filter((item) => item[atributoPk] === valores[':pk'])
      .filter((item) => valores[':sk'] === undefined || item.sk.startsWith(valores[':sk']))
      .sort((a, b) => comparar(a[atributoSk], b[atributoSk]))

    if (entrada.ExclusiveStartKey) {
      const inicio = encontrados.findIndex((item) => id(item) === id(entrada.ExclusiveStartKey))
      encontrados = encontrados.slice(inicio + 1)
    }
    const tamanho = Math.min(this.pagina, entrada.Limit ?? this.pagina)
    const pagina = encontrados.slice(0, tamanho)
    const haMais = encontrados.length > pagina.length
    const ultimo = pagina.at(-1)
    return {
      Items: pagina.map((item) => this.copia(item)),
      LastEvaluatedKey: haMais && ultimo ? { pk: ultimo.pk, sk: ultimo.sk } : undefined,
    }
  }

  private transacao(entrada: Item) {
    const operacoes: Item[] = entrada.TransactItems
    const motivos = operacoes.map((operacao) => {
      const put = operacao.Put
      if (!put?.ConditionExpression) return { Code: 'None' }
      const atual = this.itens.get(id(put.Item))
      const atendida =
        put.ConditionExpression === 'attribute_not_exists(pk)'
          ? atual === undefined
          : atual?.versao === put.ExpressionAttributeValues[':versaoLida']
      return { Code: atendida ? 'None' : 'ConditionalCheckFailed' }
    })
    if (motivos.some((m) => m.Code !== 'None')) {
      const erro = new Error('Transaction cancelled') as Error & { CancellationReasons: Item[] }
      erro.name = 'TransactionCanceledException'
      erro.CancellationReasons = motivos
      throw erro
    }
    for (const operacao of operacoes) {
      if (operacao.Put) this.itens.set(id(operacao.Put.Item), structuredClone(operacao.Put.Item))
      else this.itens.delete(id(operacao.Delete.Key))
    }
    return {}
  }
}
