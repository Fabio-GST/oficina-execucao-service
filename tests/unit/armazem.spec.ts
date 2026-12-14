import { test } from '@japa/runner'
import {
  ConflitoDeConcorrencia,
  type ArmazemDeDocumentos,
} from '#shared/use-cases/armazem-de-documentos'
import { ArmazemEmMemoria } from '#shared/frameworks-drivers/armazem/armazem-em-memoria'
import { ArmazemDynamoDb } from '#shared/frameworks-drivers/armazem/armazem-dynamodb'
import {
  ArmazemTransacional,
  UnidadeDeTrabalhoDeDocumentos,
} from '#shared/frameworks-drivers/armazem/unidade-de-trabalho-de-documentos'
import { capturarErro } from '#tests/helpers/erros'
import { DynamoDbFalso } from '#tests/helpers/dynamodb-falso'

const doc = (pk: string, sk: string, extra: Record<string, unknown> = {}) => ({ pk, sk, ...extra })
const gravar = (documento: ReturnType<typeof doc>, condicao?: any) =>
  ({ tipo: 'gravar', documento, condicao }) as const

/**
 * O mesmo contrato vale para o armazém em memória (testes) e para o adaptador
 * DynamoDB (produção, aqui sobre um dublê do cliente): é isso que garante que
 * o que passa nos testes em memória se comporta igual no banco real.
 */
const implementacoes: [string, () => ArmazemDeDocumentos][] = [
  ['em memória', () => new ArmazemEmMemoria()],
  ['DynamoDB', () => new ArmazemDynamoDb('tabela-teste', new DynamoDbFalso())],
]

for (const [nome, criar] of implementacoes) {
  test.group(`Armazém de documentos (${nome})`, () => {
    test('grava e obtém por chave; chave inexistente devolve null', async ({ assert }) => {
      const armazem = criar()
      await armazem.transacionar([gravar(doc('A', '1', { nome: 'x' }))])
      assert.deepInclude(await armazem.obter({ pk: 'A', sk: '1' }), { nome: 'x' })
      assert.isNull(await armazem.obter({ pk: 'A', sk: '2' }))
    })

    test('o documento devolvido é uma cópia', async ({ assert }) => {
      const armazem = criar()
      await armazem.transacionar([gravar(doc('A', '1', { lista: [1] }))])
      const lido = await armazem.obter({ pk: 'A', sk: '1' })
      ;(lido!.lista as number[]).push(2)
      const relido = await armazem.obter({ pk: 'A', sk: '1' })
      assert.deepEqual(relido!.lista, [1])
    })

    test('obterVarios devolve só os existentes, mesmo com muitos itens', async ({ assert }) => {
      const armazem = criar()
      await armazem.transacionar([1, 2, 3, 4, 5].map((n) => gravar(doc('A', String(n)))))
      const chaves = [1, 2, 3, 4, 5, 9].map((n) => ({ pk: 'A', sk: String(n) }))
      const encontrados = await armazem.obterVarios(chaves)
      assert.deepEqual(encontrados.map((d) => d.sk).sort(), ['1', '2', '3', '4', '5'])
      assert.deepEqual(await armazem.obterVarios([]), [])
    })

    test('consulta a partição em ordem, com e sem prefixo', async ({ assert }) => {
      const armazem = criar()
      await armazem.transacionar([
        gravar(doc('OS#1', 'DIAGNOSTICO#0002')),
        gravar(doc('OS#1', 'EXECUCAO')),
        gravar(doc('OS#1', 'DIAGNOSTICO#0001')),
        gravar(doc('OS#1', 'DIAGNOSTICO#0003')),
        gravar(doc('OS#2', 'DIAGNOSTICO#0001')),
      ])
      const diagnosticos = await armazem.consultarParticao('OS#1', 'DIAGNOSTICO#')
      assert.deepEqual(
        diagnosticos.map((d) => d.sk),
        ['DIAGNOSTICO#0001', 'DIAGNOSTICO#0002', 'DIAGNOSTICO#0003']
      )
      assert.lengthOf(await armazem.consultarParticao('OS#1'), 4)
      assert.lengthOf(await armazem.consultarParticao('OS#9'), 0)
    })

    test('consulta o índice em ordem e respeita o limite', async ({ assert }) => {
      const armazem = criar()
      await armazem.transacionar([
        gravar(doc('A', '1', { gsi1pk: 'FILA', gsi1sk: '1#c' })),
        gravar(doc('A', '2', { gsi1pk: 'FILA', gsi1sk: '0#z' })),
        gravar(doc('A', '3', { gsi1pk: 'FILA', gsi1sk: '1#a' })),
        gravar(doc('A', '4', { gsi1pk: 'OUTRO', gsi1sk: '0' })),
        gravar(doc('A', '5')),
      ])
      const fila = await armazem.consultarIndice('FILA')
      assert.deepEqual(
        fila.map((d) => d.sk),
        ['2', '3', '1']
      )
      const limitada = await armazem.consultarIndice('FILA', 1)
      assert.deepEqual(
        limitada.map((d) => d.sk),
        ['2']
      )
      assert.lengthOf(await armazem.consultarIndice('FILA', 3), 3)
    })

    test('condição naoExiste recusa sobrescrever', async ({ assert }) => {
      const armazem = criar()
      await armazem.transacionar([gravar(doc('A', '1'), { naoExiste: true })])
      const erro = await capturarErro(() =>
        armazem.transacionar([gravar(doc('A', '1'), { naoExiste: true })])
      )
      assert.instanceOf(erro, ConflitoDeConcorrencia)
    })

    test('condição de versão só grava se o documento não mudou', async ({ assert }) => {
      const armazem = criar()
      await armazem.transacionar([gravar(doc('A', '1', { versao: 1, saldo: 10 }))])
      await armazem.transacionar([gravar(doc('A', '1', { versao: 2, saldo: 8 }), { versao: 1 })])
      const erro = await capturarErro(() =>
        armazem.transacionar([gravar(doc('A', '1', { versao: 2, saldo: 5 }), { versao: 1 })])
      )
      assert.instanceOf(erro, ConflitoDeConcorrencia)
      const atual = await armazem.obter({ pk: 'A', sk: '1' })
      assert.equal(atual!.saldo, 8)
    })

    test('a transação é tudo ou nada', async ({ assert }) => {
      const armazem = criar()
      await armazem.transacionar([gravar(doc('A', 'existente'))])
      const erro = await capturarErro(() =>
        armazem.transacionar([
          gravar(doc('A', 'novo')),
          gravar(doc('A', 'existente'), { naoExiste: true }),
        ])
      )
      assert.instanceOf(erro, ConflitoDeConcorrencia)
      assert.isNull(await armazem.obter({ pk: 'A', sk: 'novo' }))
    })

    test('remove documentos e aceita transação vazia', async ({ assert }) => {
      const armazem = criar()
      await armazem.transacionar([gravar(doc('A', '1'))])
      await armazem.transacionar([{ tipo: 'remover', chave: { pk: 'A', sk: '1' } }])
      await armazem.transacionar([])
      assert.isNull(await armazem.obter({ pk: 'A', sk: '1' }))
    })
  })
}

test.group('Adaptador DynamoDB', () => {
  test('lê com consistência forte e consulta o índice gsi1', async ({ assert }) => {
    const cliente = new DynamoDbFalso()
    const armazem = new ArmazemDynamoDb('oficina-execucao-hml', cliente)
    await armazem.obter({ pk: 'A', sk: '1' })
    await armazem.consultarIndice('FILA')

    const [get, query] = cliente.comandos
    assert.equal(get.entrada.TableName, 'oficina-execucao-hml')
    assert.isTrue(get.entrada.ConsistentRead)
    assert.equal(query.entrada.IndexName, 'gsi1')
  })

  test('recusa transação acima do limite do serviço', async ({ assert }) => {
    const armazem = new ArmazemDynamoDb('t', new DynamoDbFalso())
    const operacoes = Array.from({ length: 101 }, (_, i) => gravar(doc('A', String(i))))
    const erro = await capturarErro(() => armazem.transacionar(operacoes))
    assert.match((erro as Error).message, /excede o limite de 100/)
  })

  test('conflito entre transações simultâneas vira ConflitoDeConcorrencia', async ({ assert }) => {
    const cliente = new DynamoDbFalso()
    const cancelada = new Error('cancelada') as Error & { CancellationReasons: unknown[] }
    cancelada.name = 'TransactionCanceledException'
    cancelada.CancellationReasons = [{ Code: 'TransactionConflict' }]
    cliente.proximoErro = cancelada
    const armazem = new ArmazemDynamoDb('t', cliente)
    const erro = await capturarErro(() => armazem.transacionar([gravar(doc('A', '1'))]))
    assert.instanceOf(erro, ConflitoDeConcorrencia)
  })

  test('outros erros do serviço são propagados como vieram', async ({ assert }) => {
    for (const erroDoServico of [
      Object.assign(new Error('throttling'), { name: 'ProvisionedThroughputExceededException' }),
      Object.assign(new Error('validação'), { name: 'TransactionCanceledException' }),
    ]) {
      const cliente = new DynamoDbFalso()
      cliente.proximoErro = erroDoServico
      const armazem = new ArmazemDynamoDb('t', cliente)
      const erro = await capturarErro(() => armazem.transacionar([gravar(doc('A', '1'))]))
      assert.strictEqual(erro, erroDoServico)
    }
  })

  test('cria o cliente padrão do SDK quando nenhum é informado', ({ assert }) => {
    assert.doesNotThrow(() => new ArmazemDynamoDb('t'))
  })
})

test.group('Unidade de Trabalho de documentos', () => {
  function montar() {
    const real = new ArmazemEmMemoria()
    const armazem = new ArmazemTransacional(real)
    return { real, armazem, unidade: new UnidadeDeTrabalhoDeDocumentos(armazem) }
  }

  test('fora da unidade, grava direto', async ({ assert }) => {
    const { real, armazem } = montar()
    await armazem.transacionar([gravar(doc('A', '1'))])
    assert.isNotNull(await real.obter({ pk: 'A', sk: '1' }))
  })

  test('dentro da unidade, só confirma ao final e devolve o resultado', async ({ assert }) => {
    const { real, armazem, unidade } = montar()
    const resultado = await unidade.executar(async () => {
      await armazem.transacionar([gravar(doc('A', '1')), gravar(doc('A', '2'))])
      assert.isNull(await real.obter({ pk: 'A', sk: '1' }))
      return 'ok'
    })
    assert.equal(resultado, 'ok')
    assert.lengthOf(await real.consultarParticao('A'), 2)
  })

  test('erro dentro da unidade descarta todas as escritas', async ({ assert }) => {
    const { real, armazem, unidade } = montar()
    const erro = await capturarErro(() =>
      unidade.executar(async () => {
        await armazem.transacionar([gravar(doc('A', '1'))])
        throw new Error('falhou')
      })
    )
    assert.equal((erro as Error).message, 'falhou')
    assert.lengthOf(await real.consultarParticao('A'), 0)
  })

  test('leitura por chave enxerga as escritas pendentes, inclusive remoção', async ({ assert }) => {
    const { real, armazem, unidade } = montar()
    await real.transacionar([gravar(doc('A', 'antigo'))])
    await unidade.executar(async () => {
      await armazem.transacionar([
        gravar(doc('A', 'novo', { n: 1 })),
        { tipo: 'remover', chave: { pk: 'A', sk: 'antigo' } },
      ])
      assert.deepInclude(await armazem.obter({ pk: 'A', sk: 'novo' }), { n: 1 })
      assert.isNull(await armazem.obter({ pk: 'A', sk: 'antigo' }))
      const varios = await armazem.obterVarios([
        { pk: 'A', sk: 'novo' },
        { pk: 'A', sk: 'antigo' },
      ])
      assert.lengthOf(varios, 1)
      // Consultas leem apenas o que já foi confirmado.
      const confirmados = await armazem.consultarParticao('A')
      assert.deepEqual(
        confirmados.map((d) => d.sk),
        ['antigo']
      )
    })
    const aoFinal = await real.consultarParticao('A')
    assert.deepEqual(
      aoFinal.map((d) => d.sk),
      ['novo']
    )
  })

  test('duas escritas no mesmo documento viram uma, com a condição da primeira', async ({
    assert,
  }) => {
    const { real, armazem, unidade } = montar()
    await real.transacionar([gravar(doc('A', '1', { versao: 1, saldo: 10 }))])
    await unidade.executar(async () => {
      await armazem.transacionar([gravar(doc('A', '1', { versao: 2, saldo: 8 }), { versao: 1 })])
      await armazem.transacionar([gravar(doc('A', '1', { versao: 3, saldo: 6 }), { versao: 2 })])
    })
    assert.deepInclude(await real.obter({ pk: 'A', sk: '1' }), { versao: 3, saldo: 6 })
  })

  test('conflito na confirmação desfaz a unidade inteira', async ({ assert }) => {
    const { real, armazem, unidade } = montar()
    await real.transacionar([gravar(doc('A', '1', { versao: 1 }))])
    const erro = await capturarErro(() =>
      unidade.executar(async () => {
        await armazem.transacionar([gravar(doc('B', 'novo'))])
        await armazem.transacionar([gravar(doc('A', '1', { versao: 2 }), { versao: 1 })])
        // Outra requisição altera o documento antes da confirmação.
        await real.transacionar([gravar(doc('A', '1', { versao: 2 }))])
      })
    )
    assert.instanceOf(erro, ConflitoDeConcorrencia)
    assert.isNull(await real.obter({ pk: 'B', sk: 'novo' }))
  })

  test('unidade aninhada participa da externa', async ({ assert }) => {
    const { real, armazem, unidade } = montar()
    const erro = await capturarErro(() =>
      unidade.executar(async () => {
        await unidade.executar(() => armazem.transacionar([gravar(doc('A', '1'))]))
        assert.isNull(await real.obter({ pk: 'A', sk: '1' }))
        throw new Error('externa falhou')
      })
    )
    assert.equal((erro as Error).message, 'externa falhou')
    assert.isNull(await real.obter({ pk: 'A', sk: '1' }))
  })

  test('sem escritas pendentes, obterVarios e consulta ao índice vão ao armazém real', async ({
    assert,
  }) => {
    const { real, armazem, unidade } = montar()
    await real.transacionar([gravar(doc('A', '1', { gsi1pk: 'X', gsi1sk: '1' }))])
    await unidade.executar(async () => {
      assert.lengthOf(await armazem.obterVarios([{ pk: 'A', sk: '1' }]), 1)
      assert.lengthOf(await armazem.consultarIndice('X'), 1)
    })
  })
})
