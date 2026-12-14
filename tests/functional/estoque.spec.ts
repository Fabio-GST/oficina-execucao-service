import { test } from '@japa/runner'
import { prepararArmazem, logarComoAdmin } from '#tests/helpers/armazem'

test.group('HTTP Estoque (Peças)', (group) => {
  prepararArmazem(group)

  test('exige autenticação', async ({ client }) => {
    const r = await client.get('/execucao/parts')
    r.assertStatus(401)
  })

  test('cria, consulta, atualiza, ajusta, reserva, utiliza, mínimo e remove', async ({
    client,
    assert,
  }) => {
    const { autenticar } = await logarComoAdmin(client)

    const criado = await autenticar(
      client.post('/execucao/parts').json({ nome: 'Óleo 5W30', preco: 45, quantidadeEstoque: 10 })
    )
    criado.assertStatus(201)
    const id = criado.body().id

    const show = await autenticar(client.get(`/execucao/parts/${id}`))
    show.assertStatus(200)

    const index = await autenticar(client.get('/execucao/parts'))
    index.assertStatus(200)

    const atualizado = await autenticar(client.put(`/execucao/parts/${id}`).json({ preco: 50 }))
    atualizado.assertStatus(200)
    assert.equal(atualizado.body().preco, 50)

    const ajustado = await autenticar(
      client.patch(`/execucao/parts/${id}/stock`).json({ quantidade: 20 })
    )
    ajustado.assertStatus(200)
    assert.equal(ajustado.body().quantidadeEstoque, 20)

    const reservado = await autenticar(
      client.post(`/execucao/parts/${id}/reservations`).json({ quantidade: 5 })
    )
    reservado.assertStatus(200)
    assert.equal(reservado.body().quantidadeReservada, 5)

    const utilizado = await autenticar(
      client.post(`/execucao/parts/${id}/usage`).json({ quantidade: 5 })
    )
    utilizado.assertStatus(200)
    assert.equal(utilizado.body().quantidadeReservada, 0)

    const minimo = await autenticar(
      client.patch(`/execucao/parts/${id}/minimum-stock`).json({ estoqueMinimo: 3 })
    )
    minimo.assertStatus(200)
    assert.equal(minimo.body().estoqueMinimo, 3)

    const removido = await autenticar(client.delete(`/execucao/parts/${id}`))
    removido.assertStatus(204)
  })

  test('fluxo de compra: solicita e recebe (repõe estoque)', async ({ client, assert }) => {
    const { autenticar } = await logarComoAdmin(client)
    const criado = await autenticar(
      client.post('/execucao/parts').json({ nome: 'Correia', preco: 80, quantidadeEstoque: 1 })
    )
    const id = criado.body().id

    const solicitacao = await autenticar(
      client.post(`/execucao/parts/${id}/purchase-orders`).json({ quantidade: 10 })
    )
    solicitacao.assertStatus(201)

    const recebida = await autenticar(
      client.post(`/execucao/purchase-orders/${solicitacao.body().id}/receive`)
    )
    recebida.assertStatus(200)

    const peca = await autenticar(client.get(`/execucao/parts/${id}`))
    assert.equal(peca.body().quantidadeEstoque, 11)
  })

  test('rejeita payload inválido com 422', async ({ client }) => {
    const { autenticar } = await logarComoAdmin(client)
    const r = await autenticar(client.post('/execucao/parts').json({ nome: 'x' }))
    r.assertStatus(422)
  })

  test('peça inexistente retorna 404', async ({ client }) => {
    const { autenticar } = await logarComoAdmin(client)
    const r = await autenticar(client.get('/execucao/parts/inexistente'))
    r.assertStatus(404)
  })
})
