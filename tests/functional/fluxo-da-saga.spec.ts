import { test } from '@japa/runner'
import {
  comando,
  logarComoAdmin,
  mensagensPublicadas,
  prepararArmazem,
  receber,
  tiposPublicados,
} from '#tests/helpers/armazem'
import { novaOrdem, VEICULO } from '#tests/helpers/cenario'
import { errosDeContrato } from '#tests/helpers/contrato'
import type { ItemDeContrato } from '#shared/use-cases/mensagem'

/*
 * A participação do Execução Service na Saga da Ordem de Serviço, de ponta a
 * ponta dentro do serviço: os comandos chegam como chegariam da fila, o
 * mecânico age pela API HTTP e os eventos publicados são conferidos contra o
 * contrato compartilhado. O OS Service (orquestrador) e o Billing Service são
 * representados pelas mensagens que enviariam.
 */
test.group('Fluxo da Saga no Execução Service', (group) => {
  prepararArmazem(group)

  async function montarCatalogo(autenticar: (r: any) => any, client: any) {
    const servico = await autenticar(
      client.post('/execucao/services').json({ nome: 'Troca de pastilhas', preco: 180 })
    )
    const peca = await autenticar(
      client.post('/execucao/parts').json({
        nome: 'Pastilha de freio',
        preco: 129.9,
        quantidadeEstoque: 4,
        estoqueMinimo: 1,
      })
    )
    return { servicoId: servico.body().id as string, pecaId: peca.body().id as string }
  }

  async function diagnosticar(
    autenticar: (r: any) => any,
    client: any,
    ordemServicoId: string,
    catalogo: { servicoId: string; pecaId: string },
    quantidadeDePecas: number
  ) {
    const base = `/execucao/work-orders/${ordemServicoId}/diagnosis`
    await autenticar(client.post(`${base}/start`))
    await autenticar(
      client
        .post(`${base}/items`)
        .json({ tipo: 'SERVICO', referenciaId: catalogo.servicoId, quantidade: 1 })
    )
    await autenticar(
      client
        .post(`${base}/items`)
        .json({ tipo: 'PECA', referenciaId: catalogo.pecaId, quantidade: quantidadeDePecas })
    )
    const concluido = await autenticar(client.post(`${base}/completion`).json({}))
    concluido.assertStatus(200)
  }

  test('fluxo feliz: diagnóstico → fila → execução → finalização', async ({ client, assert }) => {
    const { autenticar } = await logarComoAdmin(client)
    const catalogo = await montarCatalogo(autenticar, client)
    const ids = novaOrdem()

    // 1. O orquestrador pede o diagnóstico.
    await receber(
      comando(
        'IniciarDiagnostico',
        ids.ordemServicoId,
        { revisao: 1, prioridade: 'ALTA', veiculo: VEICULO, descricaoDoProblema: 'Ruído ao frear' },
        ids.sagaId
      )
    )
    const pendentes = await autenticar(client.get('/execucao/diagnoses'))
    assert.lengthOf(pendentes.body(), 1)

    // 2. O mecânico diagnostica pela API.
    await diagnosticar(autenticar, client, ids.ordemServicoId, catalogo, 2)
    const publicadasNoDiagnostico = await mensagensPublicadas()
    const itens = (publicadasNoDiagnostico[1].dados as { itens: ItemDeContrato[] }).itens
    assert.lengthOf(itens, 2)

    // 3. Orçamento aprovado e pago (Billing): o orquestrador manda reservar e enfileirar.
    await receber(
      comando(
        'ReservarPecasEEnfileirar',
        ids.ordemServicoId,
        { prioridade: 'ALTA', itens },
        ids.sagaId
      )
    )
    const fila = await autenticar(client.get('/execucao/queue'))
    fila.assertStatus(200)
    assert.deepInclude(fila.body()[0], {
      posicao: 1,
      ordemServicoId: ids.ordemServicoId,
      status: 'NA_FILA',
    })
    const reservada = await autenticar(client.get(`/execucao/parts/${catalogo.pecaId}`))
    assert.deepInclude(reservada.body(), { quantidadeEstoque: 2, quantidadeReservada: 2 })

    // 4. O mecânico executa e finaliza.
    const execucao = `/execucao/work-orders/${ids.ordemServicoId}/execution`
    const iniciada = await autenticar(client.post(`${execucao}/start`))
    iniciada.assertStatus(200)
    assert.equal(iniciada.body().status, 'EM_EXECUCAO')
    const finalizada = await autenticar(client.post(`${execucao}/completion`))
    finalizada.assertStatus(200)
    assert.equal(finalizada.body().status, 'FINALIZADA')

    const baixada = await autenticar(client.get(`/execucao/parts/${catalogo.pecaId}`))
    assert.deepInclude(baixada.body(), { quantidadeEstoque: 2, quantidadeReservada: 0 })
    const consulta = await autenticar(client.get(execucao))
    assert.equal(consulta.body().status, 'FINALIZADA')
    const filaVazia = await autenticar(client.get('/execucao/queue'))
    assert.lengthOf(filaVazia.body(), 0)

    // 5. Tudo o que o serviço publicou segue o contrato e pertence à mesma Saga.
    const publicadas = await mensagensPublicadas()
    assert.deepEqual(
      publicadas.map((m) => m.tipo),
      [
        'DiagnosticoIniciado',
        'DiagnosticoConcluido',
        'ExecucaoEnfileirada',
        'ExecucaoIniciada',
        'ExecucaoFinalizada',
      ]
    )
    for (const mensagem of publicadas) {
      assert.deepEqual(errosDeContrato(mensagem), [], mensagem.tipo)
      assert.deepInclude(mensagem, {
        origem: 'execucao',
        sagaId: ids.sagaId,
        ordemServicoId: ids.ordemServicoId,
      })
    }
  })

  test('falha com compensação: sem peças, a Saga é avisada e o diagnóstico é cancelado', async ({
    client,
    assert,
  }) => {
    const { autenticar } = await logarComoAdmin(client)
    const catalogo = await montarCatalogo(autenticar, client)
    const ids = novaOrdem()
    await receber(
      comando(
        'IniciarDiagnostico',
        ids.ordemServicoId,
        { revisao: 1, prioridade: 'NORMAL', veiculo: VEICULO, descricaoDoProblema: 'Freio' },
        ids.sagaId
      )
    )
    await diagnosticar(autenticar, client, ids.ordemServicoId, catalogo, 3)
    const diagnostico = await mensagensPublicadas()
    const itens = (diagnostico[1].dados as { itens: ItemDeContrato[] }).itens

    // Entre o diagnóstico e o pagamento, outra OS consumiu o estoque.
    await autenticar(
      client.patch(`/execucao/parts/${catalogo.pecaId}/stock`).json({ quantidade: 1 })
    )

    // Passo da Saga que falha.
    await receber(
      comando(
        'ReservarPecasEEnfileirar',
        ids.ordemServicoId,
        { prioridade: 'NORMAL', itens },
        ids.sagaId
      )
    )
    const aposAFalha = await mensagensPublicadas()
    const falha = aposAFalha.at(-1)!
    assert.equal(falha.tipo, 'ReservaDePecasFalhou')
    assert.deepEqual(falha.dados, {
      pecasIndisponiveis: [
        {
          referenciaId: catalogo.pecaId,
          descricao: 'Pastilha de freio',
          solicitada: 3,
          disponivel: 1,
        },
      ],
    })
    assert.deepEqual(errosDeContrato(falha), [])
    const intacta = await autenticar(client.get(`/execucao/parts/${catalogo.pecaId}`))
    assert.deepInclude(intacta.body(), { quantidadeEstoque: 1, quantidadeReservada: 0 })

    // O orquestrador compensa: libera reservas (nenhuma) e cancela o diagnóstico.
    await receber(
      comando('LiberarReservas', ids.ordemServicoId, { motivo: 'sem peças' }, ids.sagaId)
    )
    await receber(
      comando('CancelarDiagnostico', ids.ordemServicoId, { motivo: 'sem peças' }, ids.sagaId)
    )

    const cancelado = await autenticar(
      client.get(`/execucao/work-orders/${ids.ordemServicoId}/diagnosis`)
    )
    assert.equal(cancelado.body().status, 'CANCELADO')
    const semExecucao = await autenticar(
      client.get(`/execucao/work-orders/${ids.ordemServicoId}/execution`)
    )
    semExecucao.assertStatus(404)
    assert.deepEqual(await tiposPublicados(), [
      'DiagnosticoIniciado',
      'DiagnosticoConcluido',
      'ReservaDePecasFalhou',
      'ReservasLiberadas',
      'DiagnosticoCancelado',
    ])
  })
})
