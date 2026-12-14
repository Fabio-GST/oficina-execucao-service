import { test } from '@japa/runner'
import { logarComoAdmin, prepararArmazem } from '#tests/helpers/armazem'
import { enfileirar, itemDeServico, novaOrdem, semearCatalogo } from '#tests/helpers/cenario'

test.group('HTTP Fila de Execução', (group) => {
  prepararArmazem(group)

  test('fila vazia e OS fora da fila', async ({ client, assert }) => {
    const { autenticar } = await logarComoAdmin(client)
    const fila = await autenticar(client.get('/execucao/queue'))
    fila.assertStatus(200)
    assert.deepEqual(fila.body(), [])

    const base = `/execucao/work-orders/${novaOrdem().ordemServicoId}/execution`
    for (const requisicao of [
      client.get(base),
      client.post(`${base}/start`),
      client.post(`${base}/completion`),
    ]) {
      const r = await autenticar(requisicao)
      r.assertStatus(404)
    }
  })

  test('a fila mostra a posição de cada OS e as transições inválidas retornam 422', async ({
    client,
    assert,
  }) => {
    const { autenticar } = await logarComoAdmin(client)
    const { troca } = await semearCatalogo()
    const [normal, alta] = [novaOrdem(), novaOrdem()]
    await enfileirar(normal, [itemDeServico(troca)])
    await enfileirar(alta, [itemDeServico(troca)], 'ALTA')

    const fila = await autenticar(client.get('/execucao/queue'))
    assert.deepEqual(
      fila.body().map((e: any) => [e.posicao, e.ordemServicoId, e.prioridade]),
      [
        [1, alta.ordemServicoId, 'ALTA'],
        [2, normal.ordemServicoId, 'NORMAL'],
      ]
    )

    const base = `/execucao/work-orders/${normal.ordemServicoId}/execution`
    const semIniciar = await autenticar(client.post(`${base}/completion`))
    semIniciar.assertStatus(422)
    assert.equal(semIniciar.body().erro.codigo, 'REGRA_DE_NEGOCIO_VIOLADA')

    await autenticar(client.post(`${base}/start`))
    const deNovo = await autenticar(client.post(`${base}/start`))
    deNovo.assertStatus(422)
  })
})
