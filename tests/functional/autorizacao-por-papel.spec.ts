import jwt from 'jsonwebtoken'
import { test } from '@japa/runner'
import env from '#start/env'
import { prepararArmazem, logarComoAdmin } from '#tests/helpers/armazem'

/** Token de cliente no formato emitido pela Function de autenticação por CPF. */
function tokenDeCliente() {
  return jwt.sign(
    { sub: 'cliente-1', cpf: '11144477735', papel: 'cliente' },
    env.get('JWT_SECRET'),
    { algorithm: 'HS256', expiresIn: '1h' }
  )
}

const ROTAS_ADMINISTRATIVAS = [
  '/execucao/diagnoses',
  '/execucao/queue',
  '/execucao/services',
  '/execucao/parts',
]

test.group('HTTP Autorização por papel', (group) => {
  prepararArmazem(group)

  test('sem token, toda rota de negócio retorna 401', async ({ client, assert }) => {
    for (const rota of ROTAS_ADMINISTRATIVAS) {
      const r = await client.get(rota)
      r.assertStatus(401)
      assert.equal(r.body().erro.codigo, 'NAO_AUTENTICADO')
    }
  })

  test('token de cliente em rota administrativa retorna 403', async ({ client, assert }) => {
    for (const rota of ROTAS_ADMINISTRATIVAS) {
      const r = await client.get(rota).header('Authorization', `Bearer ${tokenDeCliente()}`)
      r.assertStatus(403)
      assert.equal(r.body().erro.codigo, 'ACESSO_NEGADO')
    }
  })

  test('token de admin emitido com o segredo compartilhado é aceito', async ({ client }) => {
    const { autenticar } = await logarComoAdmin(client)
    for (const rota of ROTAS_ADMINISTRATIVAS) {
      const r = await autenticar(client.get(rota))
      r.assertStatus(200)
    }
  })

  test('token sem papel é recusado com 401', async ({ client }) => {
    const token = jwt.sign({ sub: 'x' }, env.get('JWT_SECRET'), { algorithm: 'HS256' })
    const r = await client.get('/execucao/queue').header('Authorization', `Bearer ${token}`)
    r.assertStatus(401)
  })
})
