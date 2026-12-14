import { test } from '@japa/runner'
import { prepararArmazem } from '#tests/helpers/armazem'

test.group('HTTP Correlação de requisições', () => {
  test('devolve o x-request-id recebido (ex.: do API Gateway)', async ({ client, assert }) => {
    const r = await client.get('/health').header('x-request-id', 'gw-abc-123')
    r.assertStatus(200)
    assert.equal(r.header('x-request-id'), 'gw-abc-123')
  })

  test('gera um x-request-id quando o cliente não envia', async ({ client, assert }) => {
    const r = await client.get('/health')
    r.assertStatus(200)
    const id = r.header('x-request-id')
    assert.isString(id)
    assert.isAbove((id as string).length, 8)
  })

  test('devolve o x-request-id também em respostas de erro', async ({ client, assert }) => {
    const r = await client.get('/execucao/queue').header('x-request-id', 'gw-erro-1')
    r.assertStatus(401)
    assert.equal(r.header('x-request-id'), 'gw-erro-1')
  })
})

test.group('HTTP Healthcheck e documentação', (group) => {
  prepararArmazem(group)

  test('liveness responde ok sem consultar a base', async ({ client, assert }) => {
    const r = await client.get('/health')
    r.assertStatus(200)
    assert.deepEqual(r.body(), { status: 'ok' })
  })

  test('readiness lê a base de dados e responde ok', async ({ client, assert }) => {
    const r = await client.get('/health/ready')
    r.assertStatus(200)
    assert.deepEqual(r.body(), { status: 'ok', banco: 'ok' })
  })

  test('raiz do serviço aponta para a documentação', async ({ client, assert }) => {
    const r = await client.get('/execucao')
    r.assertStatus(200)
    assert.equal(r.body().documentacao, '/execucao/docs')
  })

  test('especificação OpenAPI lista as rotas sob /execucao, por domínio', async ({
    client,
    assert,
  }) => {
    const r = await client.get('/execucao/swagger')
    r.assertStatus(200)
    const doc = r.body()
    const caminhos = Object.keys(doc.paths)
    assert.include(caminhos, '/execucao/queue')
    assert.include(caminhos, '/execucao/work-orders/{id}/diagnosis')
    assert.isTrue(caminhos.every((c) => c.startsWith('/execucao/')))
    assert.deepEqual(
      doc.tags.map((t: { name: string }) => t.name),
      ['DIAGNÓSTICO', 'FILA DE EXECUÇÃO', 'SERVIÇOS', 'ESTOQUE']
    )
  })
    // As anotações dos controllers só existem nos fontes: na suíte compilada
    // (medição de cobertura) não há o que extrair, como em produção, onde a
    // API serve o swagger.json gerado antes do build.
    .skip(!import.meta.filename.endsWith('.ts'), 'especificação é extraída dos fontes TypeScript')

  test('Swagger UI é servido em /execucao/docs', async ({ client, assert }) => {
    const r = await client.get('/execucao/docs')
    r.assertStatus(200)
    assert.include(r.text(), '/execucao/swagger')
  })
})
