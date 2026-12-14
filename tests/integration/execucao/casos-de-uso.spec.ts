import { test } from '@japa/runner'
import { executar, fazer } from '#tests/helpers/container'
import {
  comando,
  mensagensPublicadas,
  prepararArmazem,
  receber,
  tiposPublicados,
} from '#tests/helpers/armazem'
import {
  enfileirar,
  itemDePeca,
  itemDeServico,
  novaOrdem,
  saldoDe,
  semearCatalogo,
} from '#tests/helpers/cenario'
import { capturarErro } from '#tests/helpers/erros'
import { errosDeContrato } from '#tests/helpers/contrato'
import { RecursoNaoEncontrado, RegraDeNegocioViolada } from '#shared/entities/erros'
import { StatusExecucao } from '#modulos/execucao/entities/execucao'
import {
  FinalizarExecucao,
  IniciarExecucao,
  ListarFila,
  ObterExecucao,
} from '#modulos/execucao/use-cases/oficina'
import { CaixaDeSaidaDocumentos } from '#shared/interface-adapters/caixa-de-saida-documentos'
import { RepositorioDeSolicitacoesCompraDocumentos } from '#modulos/estoque/interface-adapters/gateways/repositorio-de-solicitacoes-compra-documentos'

const liberar = (ids: { ordemServicoId: string; sagaId: string }) =>
  receber(comando('LiberarReservas', ids.ordemServicoId, { motivo: 'compensação' }, ids.sagaId))

test.group('Casos de uso da Fila de Execução', (group) => {
  prepararArmazem(group)

  test('reserva as peças e coloca a OS na fila, respondendo ExecucaoEnfileirada', async ({
    assert,
  }) => {
    const { troca, pastilha, fluido } = await semearCatalogo()
    const ids = novaOrdem()
    await enfileirar(ids, [itemDeServico(troca), itemDePeca(pastilha, 4), itemDePeca(fluido, 1)])

    assert.deepEqual(await saldoDe(pastilha.id), [6, 4])
    assert.deepEqual(await saldoDe(fluido.id), [2, 1])
    const execucao = await executar(ObterExecucao, ids.ordemServicoId)
    assert.equal(execucao.status, StatusExecucao.NA_FILA)
    assert.lengthOf(execucao.itens, 3)

    const [resposta] = await mensagensPublicadas()
    assert.deepInclude(resposta, { tipo: 'ExecucaoEnfileirada', sagaId: ids.sagaId })
    assert.deepEqual(resposta.dados, { posicaoNaFila: 1 })
    assert.deepEqual(errosDeContrato(resposta), [])
  })

  test('falta de uma peça: nada é reservado e a Saga recebe ReservaDePecasFalhou', async ({
    assert,
  }) => {
    const { pastilha, fluido } = await semearCatalogo()
    const ids = novaOrdem()
    await enfileirar(ids, [itemDePeca(pastilha, 4), itemDePeca(fluido, 5)])

    assert.deepEqual(await saldoDe(pastilha.id), [10, 0])
    assert.deepEqual(await saldoDe(fluido.id), [3, 0])
    assert.instanceOf(
      await capturarErro(() => executar(ObterExecucao, ids.ordemServicoId)),
      RecursoNaoEncontrado
    )

    const [resposta] = await mensagensPublicadas()
    assert.equal(resposta.tipo, 'ReservaDePecasFalhou')
    assert.deepEqual(resposta.dados, {
      pecasIndisponiveis: [
        { referenciaId: fluido.id, descricao: 'Fluido de freio', solicitada: 5, disponivel: 3 },
      ],
    })
    assert.deepEqual(errosDeContrato(resposta), [])
  })

  test('peça que não existe no estoque conta como indisponível', async ({ assert }) => {
    const ids = novaOrdem()
    const fantasma = { id: '00000000-0000-4000-8000-000000000000', nome: 'Fantasma', preco: 1 }
    await enfileirar(ids, [itemDePeca(fantasma, 1)])
    const [resposta] = await mensagensPublicadas()
    assert.equal(resposta.tipo, 'ReservaDePecasFalhou')
    assert.deepInclude((resposta.dados as any).pecasIndisponiveis[0], { disponivel: 0 })
  })

  test('a mesma peça em dois itens é reservada pela soma', async ({ assert }) => {
    const { pastilha } = await semearCatalogo()
    await enfileirar(novaOrdem(), [itemDePeca(pastilha, 6), itemDePeca(pastilha, 5)])
    assert.deepEqual(await tiposPublicados(), ['ReservaDePecasFalhou'])
    assert.deepEqual(await saldoDe(pastilha.id), [10, 0])
  })

  test('OS só com serviços entra na fila sem tocar no estoque', async ({ assert }) => {
    const { troca } = await semearCatalogo()
    await enfileirar(novaOrdem(), [itemDeServico(troca)])
    assert.deepEqual(await tiposPublicados(), ['ExecucaoEnfileirada'])
  })

  test('comando reenviado com outro id não reserva de novo', async ({ assert }) => {
    const { pastilha } = await semearCatalogo()
    const ids = novaOrdem()
    await enfileirar(ids, [itemDePeca(pastilha, 4)])
    await enfileirar(ids, [itemDePeca(pastilha, 4)])
    assert.deepEqual(await saldoDe(pastilha.id), [6, 4])
    assert.deepEqual(await tiposPublicados(), ['ExecucaoEnfileirada', 'ExecucaoEnfileirada'])
  })

  test('fila atende prioridade ALTA primeiro e informa a posição de quem entra', async ({
    assert,
  }) => {
    const { troca } = await semearCatalogo()
    const [normal1, normal2, alta] = [novaOrdem(), novaOrdem(), novaOrdem()]
    await enfileirar(normal1, [itemDeServico(troca)])
    await new Promise((r) => setTimeout(r, 2))
    await enfileirar(normal2, [itemDeServico(troca)])
    await new Promise((r) => setTimeout(r, 2))
    await enfileirar(alta, [itemDeServico(troca)], 'ALTA')

    const fila = await executar(ListarFila)
    assert.deepEqual(
      fila.map((e) => e.ordemServicoId),
      [alta.ordemServicoId, normal1.ordemServicoId, normal2.ordemServicoId]
    )
    const publicadas = await mensagensPublicadas()
    const posicoes = publicadas.map((m) => (m.dados as any).posicaoNaFila)
    assert.deepEqual(posicoes, [1, 2, 1])
  })

  test('execução: inicia, finaliza com baixa das peças e avisa a Saga', async ({ assert }) => {
    const { pastilha } = await semearCatalogo()
    const ids = novaOrdem()
    await enfileirar(ids, [itemDePeca(pastilha, 4)])

    const iniciada = await executar(IniciarExecucao, ids.ordemServicoId)
    assert.equal(iniciada.status, StatusExecucao.EM_EXECUCAO)
    const finalizada = await executar(FinalizarExecucao, ids.ordemServicoId)
    assert.equal(finalizada.status, StatusExecucao.FINALIZADA)

    assert.deepEqual(await saldoDe(pastilha.id), [6, 0])
    assert.lengthOf(await executar(ListarFila), 0)

    const mensagens = await mensagensPublicadas()
    assert.deepEqual(
      mensagens.map((m) => m.tipo),
      ['ExecucaoEnfileirada', 'ExecucaoIniciada', 'ExecucaoFinalizada']
    )
    assert.equal((mensagens[2].dados as any).finalizadaEm, finalizada.finalizadaEm)
    for (const mensagem of mensagens) {
      assert.equal(mensagem.sagaId, ids.sagaId)
      assert.deepEqual(errosDeContrato(mensagem), [])
    }
  })

  test('baixa que deixa o estoque abaixo do mínimo abre solicitação de compra', async ({
    assert,
  }) => {
    const { pastilha } = await semearCatalogo()
    const ids = novaOrdem()
    await enfileirar(ids, [itemDePeca(pastilha, 9)])
    await executar(IniciarExecucao, ids.ordemServicoId)
    await executar(FinalizarExecucao, ids.ordemServicoId)

    assert.deepEqual(await saldoDe(pastilha.id), [1, 0])
    const compras = await fazer(RepositorioDeSolicitacoesCompraDocumentos)
    const abertas = await compras.listar()
    assert.lengthOf(abertas, 1)
    assert.deepInclude(abertas[0], { pecaId: pastilha.id, quantidade: 3 })
  })

  test('não finaliza o que não foi iniciado, e nada muda', async ({ assert }) => {
    const { pastilha } = await semearCatalogo()
    const ids = novaOrdem()
    await enfileirar(ids, [itemDePeca(pastilha, 4)])
    const erro = await capturarErro(() => executar(FinalizarExecucao, ids.ordemServicoId))
    assert.instanceOf(erro, RegraDeNegocioViolada)
    assert.deepEqual(await saldoDe(pastilha.id), [6, 4])
    assert.deepEqual(await tiposPublicados(), ['ExecucaoEnfileirada'])
  })

  test('LiberarReservas devolve as peças, tira da fila e responde', async ({ assert }) => {
    const { pastilha } = await semearCatalogo()
    const ids = novaOrdem()
    await enfileirar(ids, [itemDePeca(pastilha, 4)])
    await liberar(ids)

    assert.deepEqual(await saldoDe(pastilha.id), [10, 0])
    const execucao = await executar(ObterExecucao, ids.ordemServicoId)
    assert.equal(execucao.status, StatusExecucao.CANCELADA)
    assert.lengthOf(await executar(ListarFila), 0)

    const mensagens = await mensagensPublicadas()
    assert.equal(mensagens[1].tipo, 'ReservasLiberadas')
    assert.deepEqual(errosDeContrato(mensagens[1]), [])
  })

  test('LiberarReservas repetido ou sem execução não devolve peças duas vezes', async ({
    assert,
  }) => {
    const { pastilha } = await semearCatalogo()
    const ids = novaOrdem()
    await enfileirar(ids, [itemDePeca(pastilha, 4)])
    await liberar(ids)
    await liberar(ids)
    await liberar(novaOrdem())
    assert.deepEqual(await saldoDe(pastilha.id), [10, 0])
    assert.deepEqual(await tiposPublicados(), [
      'ExecucaoEnfileirada',
      'ReservasLiberadas',
      'ReservasLiberadas',
      'ReservasLiberadas',
    ])
  })

  test('OS compensada e aprovada de novo volta à fila com os novos itens', async ({ assert }) => {
    const { pastilha, fluido } = await semearCatalogo()
    const ids = novaOrdem()
    await enfileirar(ids, [itemDePeca(pastilha, 4)])
    await liberar(ids)
    await enfileirar(ids, [itemDePeca(fluido, 2)], 'ALTA')

    assert.deepEqual(await saldoDe(pastilha.id), [10, 0])
    assert.deepEqual(await saldoDe(fluido.id), [1, 2])
    const execucao = await executar(ObterExecucao, ids.ordemServicoId)
    assert.deepInclude(execucao, { status: StatusExecucao.NA_FILA, prioridade: 'ALTA' })
  })

  test('falha no meio do comando desfaz reserva e fila, e a reentrega conclui', async ({
    assert,
  }) => {
    const { pastilha } = await semearCatalogo()
    const ids = novaOrdem()
    const reservar = comando(
      'ReservarPecasEEnfileirar',
      ids.ordemServicoId,
      { prioridade: 'NORMAL', itens: [itemDePeca(pastilha, 4)] },
      ids.sagaId
    )

    // A falha acontece depois de a peça ter sido reservada e a execução criada.
    const caixa = await fazer(CaixaDeSaidaDocumentos)
    const registrar = caixa.registrar.bind(caixa)
    caixa.registrar = async () => {
      throw new Error('falha ao registrar a mensagem')
    }
    try {
      const erro = await capturarErro(() => receber(reservar))
      assert.equal((erro as Error).message, 'falha ao registrar a mensagem')
    } finally {
      caixa.registrar = registrar
    }
    assert.deepEqual(await saldoDe(pastilha.id), [10, 0])
    assert.lengthOf(await executar(ListarFila), 0)
    assert.deepEqual(await tiposPublicados(), [])

    // A fila reentrega a mesma mensagem e desta vez tudo é confirmado junto.
    assert.equal(await receber(reservar), 'processada')
    assert.deepEqual(await saldoDe(pastilha.id), [6, 4])
    assert.deepEqual(await tiposPublicados(), ['ExecucaoEnfileirada'])
  })

  test('OS fora da fila: consulta e ações respondem não encontrado', async ({ assert }) => {
    const { ordemServicoId } = novaOrdem()
    for (const acao of [
      () => executar(ObterExecucao, ordemServicoId),
      () => executar(IniciarExecucao, ordemServicoId),
      () => executar(FinalizarExecucao, ordemServicoId),
    ]) {
      assert.instanceOf(await capturarErro(acao), RecursoNaoEncontrado)
    }
  })
})
