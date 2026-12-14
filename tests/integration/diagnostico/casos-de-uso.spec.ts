import { test } from '@japa/runner'
import { executar } from '#tests/helpers/container'
import {
  comando,
  mensagensPublicadas,
  prepararArmazem,
  receber,
  tiposPublicados,
} from '#tests/helpers/armazem'
import { abrirDiagnostico, novaOrdem, semearCatalogo, VEICULO } from '#tests/helpers/cenario'
import { capturarErro } from '#tests/helpers/erros'
import { errosDeContrato } from '#tests/helpers/contrato'
import { RecursoNaoEncontrado, RegraDeNegocioViolada } from '#shared/entities/erros'
import { StatusDiagnostico } from '#modulos/diagnostico/entities/diagnostico'
import {
  AdicionarItemAoDiagnostico,
  AssumirDiagnostico,
  ConcluirDiagnostico,
  RegistrarFalhaNoDiagnostico,
  RemoverItemDoDiagnostico,
} from '#modulos/diagnostico/use-cases/atendimento'
import { ListarDiagnosticos, ObterDiagnostico } from '#modulos/diagnostico/use-cases/consultas'
import { InativarServico } from '#modulos/servicos/use-cases/inativar-servico'
import { AtualizarPeca } from '#modulos/estoque/use-cases/atualizar-peca'

test.group('Casos de uso de Diagnóstico', (group) => {
  prepararArmazem(group)

  test('IniciarDiagnostico abre o diagnóstico da OS, sem publicar nada ainda', async ({
    assert,
  }) => {
    const { ordemServicoId } = await abrirDiagnostico()
    const diagnostico = await executar(ObterDiagnostico, ordemServicoId)
    assert.deepInclude(diagnostico, {
      ordemServicoId,
      revisao: 1,
      status: StatusDiagnostico.ABERTO,
      prioridade: 'NORMAL',
      veiculo: VEICULO,
      total: 0,
    })
    assert.deepEqual(await tiposPublicados(), [])
  })

  test('o mesmo comando reenviado com outro id não duplica o diagnóstico', async ({ assert }) => {
    const ids = await abrirDiagnostico()
    await executar(AssumirDiagnostico, ids.ordemServicoId)
    await abrirDiagnostico(1, ids)
    const diagnostico = await executar(ObterDiagnostico, ids.ordemServicoId)
    assert.equal(diagnostico.status, StatusDiagnostico.EM_ANDAMENTO)
  })

  test('fluxo do mecânico: assume, monta os itens e conclui, publicando para a Saga', async ({
    assert,
  }) => {
    const { troca, pastilha } = await semearCatalogo()
    const { ordemServicoId, sagaId } = await abrirDiagnostico()

    await executar(AssumirDiagnostico, ordemServicoId)
    await executar(AdicionarItemAoDiagnostico, {
      ordemServicoId,
      tipo: 'SERVICO',
      referenciaId: troca.id,
      quantidade: 1,
    })
    await executar(AdicionarItemAoDiagnostico, {
      ordemServicoId,
      tipo: 'PECA',
      referenciaId: pastilha.id,
      quantidade: 2,
    })
    const concluido = await executar(ConcluirDiagnostico, {
      ordemServicoId,
      observacoes: 'Pastilhas no limite',
    })
    assert.equal(concluido.status, StatusDiagnostico.CONCLUIDO)
    assert.equal(concluido.total, 439.8)

    const [iniciado, concluidoMsg] = await mensagensPublicadas()
    assert.deepInclude(iniciado, { tipo: 'DiagnosticoIniciado', sagaId, ordemServicoId })
    assert.deepEqual(iniciado.dados, { revisao: 1 })
    assert.equal(concluidoMsg.tipo, 'DiagnosticoConcluido')
    assert.deepEqual(concluidoMsg.dados, {
      revisao: 1,
      observacoes: 'Pastilhas no limite',
      itens: [
        {
          tipo: 'SERVICO',
          referenciaId: troca.id,
          descricao: 'Troca de pastilhas',
          precoUnitarioCentavos: 18000,
          quantidade: 1,
        },
        {
          tipo: 'PECA',
          referenciaId: pastilha.id,
          descricao: 'Pastilha de freio',
          precoUnitarioCentavos: 12990,
          quantidade: 2,
        },
      ],
    })
    assert.deepEqual(errosDeContrato(iniciado), [])
    assert.deepEqual(errosDeContrato(concluidoMsg), [])
  })

  test('o preço do item é o vigente quando ele entra no diagnóstico', async ({ assert }) => {
    const { pastilha } = await semearCatalogo()
    const { ordemServicoId } = await abrirDiagnostico()
    await executar(AssumirDiagnostico, ordemServicoId)
    const entrada = {
      ordemServicoId,
      tipo: 'PECA' as const,
      referenciaId: pastilha.id,
      quantidade: 1,
    }
    await executar(AdicionarItemAoDiagnostico, entrada)
    await executar(AtualizarPeca, { id: pastilha.id, preco: 150 })

    const antes = await executar(ObterDiagnostico, ordemServicoId)
    assert.equal(antes.itens[0].precoUnitario, 129.9)

    const depois = await executar(AdicionarItemAoDiagnostico, entrada)
    assert.deepInclude(depois.itens[0], { precoUnitario: 150, quantidade: 2 })
  })

  test('recusa item fora do catálogo e serviço inativo', async ({ assert }) => {
    const { troca } = await semearCatalogo()
    const { ordemServicoId } = await abrirDiagnostico()
    await executar(AssumirDiagnostico, ordemServicoId)
    const base = { ordemServicoId, quantidade: 1 }

    for (const tipo of ['SERVICO', 'PECA'] as const) {
      const erro = await capturarErro(() =>
        executar(AdicionarItemAoDiagnostico, {
          ...base,
          tipo,
          referenciaId: '00000000-0000-4000-8000-000000000000',
        })
      )
      assert.instanceOf(erro, RecursoNaoEncontrado)
    }

    await executar(InativarServico, troca.id)
    const inativo = await capturarErro(() =>
      executar(AdicionarItemAoDiagnostico, { ...base, tipo: 'SERVICO', referenciaId: troca.id })
    )
    assert.instanceOf(inativo, RegraDeNegocioViolada)
  })

  test('remove item do diagnóstico', async ({ assert }) => {
    const { troca } = await semearCatalogo()
    const { ordemServicoId } = await abrirDiagnostico()
    await executar(AssumirDiagnostico, ordemServicoId)
    const item = { ordemServicoId, tipo: 'SERVICO' as const, referenciaId: troca.id }
    await executar(AdicionarItemAoDiagnostico, { ...item, quantidade: 1 })
    const semItens = await executar(RemoverItemDoDiagnostico, item)
    assert.lengthOf(semItens.itens, 0)
  })

  test('concluir sem itens não altera nada nem publica', async ({ assert }) => {
    const { ordemServicoId } = await abrirDiagnostico()
    await executar(AssumirDiagnostico, ordemServicoId)
    const erro = await capturarErro(() => executar(ConcluirDiagnostico, { ordemServicoId }))
    assert.instanceOf(erro, RegraDeNegocioViolada)
    assert.deepEqual(await tiposPublicados(), ['DiagnosticoIniciado'])
    const atual = await executar(ObterDiagnostico, ordemServicoId)
    assert.equal(atual.status, StatusDiagnostico.EM_ANDAMENTO)
  })

  test('falha no diagnóstico publica DiagnosticoFalhou com o motivo', async ({ assert }) => {
    const { ordemServicoId } = await abrirDiagnostico()
    const falho = await executar(RegistrarFalhaNoDiagnostico, {
      ordemServicoId,
      motivo: 'Veículo sem condições de teste',
    })
    assert.equal(falho.status, StatusDiagnostico.FALHOU)
    const [mensagem] = await mensagensPublicadas()
    assert.equal(mensagem.tipo, 'DiagnosticoFalhou')
    assert.deepEqual(mensagem.dados, { motivo: 'Veículo sem condições de teste' })
    assert.deepEqual(errosDeContrato(mensagem), [])
  })

  test('CancelarDiagnostico compensa e responde, encadeando a causa', async ({ assert }) => {
    const ids = await abrirDiagnostico()
    const cancelar = comando('CancelarDiagnostico', ids.ordemServicoId, { motivo: 'x' }, ids.sagaId)
    assert.equal(await receber(cancelar), 'processada')

    const diagnostico = await executar(ObterDiagnostico, ids.ordemServicoId)
    assert.equal(diagnostico.status, StatusDiagnostico.CANCELADO)
    const [resposta] = await mensagensPublicadas()
    assert.deepInclude(resposta, {
      tipo: 'DiagnosticoCancelado',
      sagaId: ids.sagaId,
      causadaPor: cancelar.id,
    })
    assert.deepEqual(errosDeContrato(resposta), [])

    // Reentrega do mesmo comando: nada de novo é publicado.
    assert.equal(await receber(cancelar), 'duplicada')
    assert.lengthOf(await mensagensPublicadas(), 1)
  })

  test('CancelarDiagnostico sem diagnóstico ainda assim responde ao orquestrador', async ({
    assert,
  }) => {
    const ids = novaOrdem()
    await receber(comando('CancelarDiagnostico', ids.ordemServicoId, { motivo: 'x' }, ids.sagaId))
    assert.deepEqual(await tiposPublicados(), ['DiagnosticoCancelado'])
  })

  test('renegociação abre nova revisão, que passa a ser a vigente', async ({ assert }) => {
    const { troca } = await semearCatalogo()
    const ids = await abrirDiagnostico(1)
    await executar(AssumirDiagnostico, ids.ordemServicoId)
    await executar(AdicionarItemAoDiagnostico, {
      ordemServicoId: ids.ordemServicoId,
      tipo: 'SERVICO',
      referenciaId: troca.id,
      quantidade: 1,
    })
    await executar(ConcluirDiagnostico, { ordemServicoId: ids.ordemServicoId })

    await abrirDiagnostico(2, ids)
    const vigente = await executar(ObterDiagnostico, ids.ordemServicoId)
    assert.deepInclude(vigente, { revisao: 2, status: StatusDiagnostico.ABERTO })
    assert.lengthOf(vigente.itens, 0)
  })

  test('lista os pendentes (em andamento e abertos) ou por status', async ({ assert }) => {
    const primeira = await abrirDiagnostico()
    const segunda = await abrirDiagnostico()
    const terceira = await abrirDiagnostico()
    await executar(AssumirDiagnostico, segunda.ordemServicoId)
    await executar(RegistrarFalhaNoDiagnostico, {
      ordemServicoId: terceira.ordemServicoId,
      motivo: 'sem condições',
    })

    const pendentes = await executar(ListarDiagnosticos, undefined)
    assert.deepEqual(
      pendentes.map((d) => d.ordemServicoId),
      [segunda.ordemServicoId, primeira.ordemServicoId]
    )
    const falhos = await executar(ListarDiagnosticos, StatusDiagnostico.FALHOU)
    assert.deepEqual(
      falhos.map((d) => d.ordemServicoId),
      [terceira.ordemServicoId]
    )
  })

  test('OS sem diagnóstico: consulta e ações respondem não encontrado', async ({ assert }) => {
    const { ordemServicoId } = novaOrdem()
    for (const acao of [
      () => executar(ObterDiagnostico, ordemServicoId),
      () => executar(AssumirDiagnostico, ordemServicoId),
    ]) {
      assert.instanceOf(await capturarErro(acao), RecursoNaoEncontrado)
    }
  })
})
