import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import {
  BatchGetCommand,
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
  type BatchGetCommandOutput,
  type QueryCommandInput,
  type QueryCommandOutput,
  type TransactWriteCommandInput,
} from '@aws-sdk/lib-dynamodb'
import {
  ConflitoDeConcorrencia,
  type ArmazemDeDocumentos,
  type ChaveDeDocumento,
  type Documento,
  type OperacaoDeEscrita,
} from '#shared/use-cases/armazem-de-documentos'

type ItemDeTransacao = NonNullable<TransactWriteCommandInput['TransactItems']>[number]

/** Limites do DynamoDB por chamada. */
const MAXIMO_POR_LEITURA_EM_LOTE = 100
const MAXIMO_POR_TRANSACAO = 100
export const NOME_DO_INDICE = 'gsi1'

/**
 * Armazém de documentos sobre uma tabela única do DynamoDB (chaves `pk`/`sk` e
 * índice secundário global `gsi1` com `gsi1pk`/`gsi1sk`). As credenciais e o
 * endpoint vêm da cadeia padrão do SDK (role do nó no EKS; `AWS_ENDPOINT_URL`
 * para LocalStack).
 */
export class ArmazemDynamoDb implements ArmazemDeDocumentos {
  constructor(
    private readonly tabela: string,
    private readonly cliente: Pick<DynamoDBDocumentClient, 'send'> = DynamoDBDocumentClient.from(
      new DynamoDBClient({}),
      { marshallOptions: { removeUndefinedValues: true } }
    )
  ) {}

  async obter(chave: ChaveDeDocumento): Promise<Documento | null> {
    const resposta = await this.cliente.send(
      new GetCommand({
        TableName: this.tabela,
        Key: { pk: chave.pk, sk: chave.sk },
        ConsistentRead: true,
      })
    )
    return (resposta.Item as Documento | undefined) ?? null
  }

  async obterVarios(chaves: ChaveDeDocumento[]): Promise<Documento[]> {
    const encontrados: Documento[] = []
    for (let i = 0; i < chaves.length; i += MAXIMO_POR_LEITURA_EM_LOTE) {
      let pendentes: Record<string, unknown>[] | undefined = chaves
        .slice(i, i + MAXIMO_POR_LEITURA_EM_LOTE)
        .map((c) => ({ pk: c.pk, sk: c.sk }))
      // O serviço pode devolver parte das chaves como não processadas.
      while (pendentes && pendentes.length > 0) {
        const resposta: BatchGetCommandOutput = await this.cliente.send(
          new BatchGetCommand({
            RequestItems: { [this.tabela]: { Keys: pendentes, ConsistentRead: true } },
          })
        )
        encontrados.push(...((resposta.Responses?.[this.tabela] ?? []) as Documento[]))
        pendentes = resposta.UnprocessedKeys?.[this.tabela]?.Keys
      }
    }
    return encontrados
  }

  consultarParticao(pk: string, prefixoSk?: string): Promise<Documento[]> {
    return this.consultar({
      KeyConditionExpression: prefixoSk ? 'pk = :pk AND begins_with(sk, :sk)' : 'pk = :pk',
      ExpressionAttributeValues: prefixoSk ? { ':pk': pk, ':sk': prefixoSk } : { ':pk': pk },
      ConsistentRead: true,
    })
  }

  consultarIndice(gsi1pk: string, limite?: number): Promise<Documento[]> {
    return this.consultar(
      {
        IndexName: NOME_DO_INDICE,
        KeyConditionExpression: 'gsi1pk = :pk',
        ExpressionAttributeValues: { ':pk': gsi1pk },
      },
      limite
    )
  }

  private async consultar(
    parametros: Omit<QueryCommandInput, 'TableName'>,
    limite?: number
  ): Promise<Documento[]> {
    const encontrados: Documento[] = []
    let inicio: Record<string, unknown> | undefined
    do {
      const resposta: QueryCommandOutput = await this.cliente.send(
        new QueryCommand({
          ...parametros,
          TableName: this.tabela,
          ExclusiveStartKey: inicio,
          Limit: limite === undefined ? undefined : limite - encontrados.length,
        })
      )
      encontrados.push(...((resposta.Items ?? []) as Documento[]))
      inicio = resposta.LastEvaluatedKey
    } while (inicio && (limite === undefined || encontrados.length < limite))
    return encontrados
  }

  async transacionar(operacoes: OperacaoDeEscrita[]): Promise<void> {
    if (operacoes.length === 0) return
    if (operacoes.length > MAXIMO_POR_TRANSACAO) {
      throw new Error(
        `Transação com ${operacoes.length} operações excede o limite de ${MAXIMO_POR_TRANSACAO} do DynamoDB.`
      )
    }

    try {
      await this.cliente.send(
        new TransactWriteCommand({ TransactItems: operacoes.map((o) => this.paraItem(o)) })
      )
    } catch (erro) {
      if (ehCondicaoNaoAtendida(erro)) throw new ConflitoDeConcorrencia()
      throw erro
    }
  }

  private paraItem(operacao: OperacaoDeEscrita): ItemDeTransacao {
    if (operacao.tipo === 'remover') {
      return {
        Delete: { TableName: this.tabela, Key: { pk: operacao.chave.pk, sk: operacao.chave.sk } },
      }
    }
    const base = { TableName: this.tabela, Item: operacao.documento }
    if (!operacao.condicao) return { Put: base }
    if ('naoExiste' in operacao.condicao) {
      return { Put: { ...base, ConditionExpression: 'attribute_not_exists(pk)' } }
    }
    return {
      Put: {
        ...base,
        ConditionExpression: 'versao = :versaoLida',
        ExpressionAttributeValues: { ':versaoLida': operacao.condicao.versao },
      },
    }
  }
}

/** A transação foi cancelada porque alguma condição de gravação falhou. */
function ehCondicaoNaoAtendida(erro: unknown): boolean {
  if (!(erro instanceof Error) || erro.name !== 'TransactionCanceledException') return false
  const motivos = (erro as { CancellationReasons?: { Code?: string }[] }).CancellationReasons ?? []
  return motivos.some(
    (m) => m.Code === 'ConditionalCheckFailed' || m.Code === 'TransactionConflict'
  )
}
