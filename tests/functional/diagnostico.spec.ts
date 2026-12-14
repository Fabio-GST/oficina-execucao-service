import { test } from '@japa/runner'
import { logarComoAdmin, prepararArmazem } from '#tests/helpers/armazem'
import { abrirDiagnostico, novaOrdem, semearCatalogo } from '#tests/helpers/cenario'

test.group('HTTP Diagnóstico', (group) => {
  prepararArmazem(group)

  test('lista por status e valida o filtro', async ({ client, assert }) => {
    const { autenticar } = await logarComoAdmin(client)
    const { ordemServicoId } = await abrirDiagnostico()

    const abertos = await autenticar(client.get('/execucao/diagnoses').qs({ status: 'ABERTO' }))
    abertos.assertStatus(200)
    assert.equal(abertos.body()[0].ordemServicoId, ordemServicoId)

    const concluidos = await autenticar(
      client.get('/execucao/diagnoses').qs({ status: 'CONCLUIDO' })
    )
    assert.lengthOf(concluidos.body(), 0)

    const invalido = await autenticar(client.get('/execucao/diagnoses').qs({ status: 'OUTRO' }))
    invalido.assertStatus(422)
  })

  test('OS sem diagnóstico retorna 404', async ({ client, assert }) => {
    const { autenticar } = await logarComoAdmin(client)
    const r = await autenticar(
      client.get(`/execucao/work-orders/${novaOrdem().ordemServicoId}/diagnosis`)
    )
    r.assertStatus(404)
    assert.equal(r.body().erro.codigo, 'RECURSO_NAO_ENCONTRADO')
  })

  test('adiciona e remove itens; payload inválido retorna 422', async ({ client, assert }) => {
    const { autenticar } = await logarComoAdmin(client)
    const { pastilha } = await semearCatalogo()
    const { ordemServicoId } = await abrirDiagnostico()
    const base = `/execucao/work-orders/${ordemServicoId}/diagnosis`
    await autenticar(client.post(`${base}/start`))

    const invalido = await autenticar(
      client.post(`${base}/items`).json({ tipo: 'PNEU', referenciaId: 'x', quantidade: 0 })
    )
    invalido.assertStatus(422)

    const adicionado = await autenticar(
      client.post(`${base}/items`).json({ tipo: 'PECA', referenciaId: pastilha.id, quantidade: 2 })
    )
    adicionado.assertStatus(200)
    assert.equal(adicionado.body().total, 259.8)

    const removido = await autenticar(client.delete(`${base}/items/PECA/${pastilha.id}`))
    removido.assertStatus(200)
    assert.lengthOf(removido.body().itens, 0)

    const tipoInvalido = await autenticar(client.delete(`${base}/items/PNEU/${pastilha.id}`))
    tipoInvalido.assertStatus(422)
  })

  test('transições inválidas retornam 422 com o código do domínio', async ({ client, assert }) => {
    const { autenticar } = await logarComoAdmin(client)
    const { ordemServicoId } = await abrirDiagnostico()
    const base = `/execucao/work-orders/${ordemServicoId}/diagnosis`

    const semAssumir = await autenticar(client.post(`${base}/completion`).json({}))
    semAssumir.assertStatus(422)
    assert.equal(semAssumir.body().erro.codigo, 'REGRA_DE_NEGOCIO_VIOLADA')

    await autenticar(client.post(`${base}/start`))
    const deNovo = await autenticar(client.post(`${base}/start`))
    deNovo.assertStatus(422)
  })

  test('registra falha com motivo; sem motivo retorna 422', async ({ client, assert }) => {
    const { autenticar } = await logarComoAdmin(client)
    const { ordemServicoId } = await abrirDiagnostico()
    const base = `/execucao/work-orders/${ordemServicoId}/diagnosis`

    const semMotivo = await autenticar(client.post(`${base}/failure`).json({}))
    semMotivo.assertStatus(422)

    const falha = await autenticar(
      client.post(`${base}/failure`).json({ motivo: 'Veículo sem condições de teste' })
    )
    falha.assertStatus(200)
    assert.deepInclude(falha.body(), {
      status: 'FALHOU',
      motivoDaFalha: 'Veículo sem condições de teste',
    })
  })
})
