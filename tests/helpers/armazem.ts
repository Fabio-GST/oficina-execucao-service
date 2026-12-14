import { randomUUID } from 'node:crypto'
import type { Group } from '@japa/runner/core'
import type { ApiClient } from '@japa/api-client'
import app from '@adonisjs/core/services/app'
import { servicoJwt } from '#shared/frameworks-drivers/jwt/servico-jwt'
import { ArmazemEmMemoria } from '#shared/frameworks-drivers/armazem/armazem-em-memoria'
import { PublicadorEmMemoria } from '#shared/frameworks-drivers/mensageria/publicador-em-memoria'
import { PublicarPendentes } from '#shared/use-cases/publicar-pendentes'
import { ProcessadorDeMensagens } from '#shared/use-cases/processador-de-mensagens'
import type { Mensagem } from '#shared/use-cases/mensagem'

/**
 * Isola os testes de um grupo: antes de cada um, esvazia o armazém em memória
 * (a "base de dados" dos testes) e as mensagens publicadas.
 */
export function prepararArmazem(group: Group) {
  group.each.setup(async () => {
    const armazem = await app.container.make(ArmazemEmMemoria)
    armazem.limpar()
    const publicador = await app.container.make(PublicadorEmMemoria)
    publicador.limpar()
  })
}

/**
 * Devolve um aplicador do header `Authorization` com um JWT de administrador.
 * Em produção esse token é emitido pelo OS Service; aqui é assinado com o
 * mesmo segredo de teste.
 */
export async function logarComoAdmin(_client?: ApiClient) {
  const token = servicoJwt.emitir({ sub: randomUUID(), papel: 'admin', nome: 'Admin de Teste' })
  const autenticar = (req: ReturnType<ApiClient['get']>) =>
    req.header('Authorization', `Bearer ${token}`)
  return { token, autenticar }
}

/**
 * Esvazia a caixa de saída (como faz o publicador em segundo plano) e devolve
 * tudo o que o serviço publicou até aqui, na ordem.
 */
export async function mensagensPublicadas(): Promise<Mensagem[]> {
  const publicarPendentes = await app.container.make(PublicarPendentes)
  while ((await publicarPendentes.executar()) > 0) {
    // repete até não restar pendente
  }
  const publicador = await app.container.make(PublicadorEmMemoria)
  return [...publicador.publicadas]
}

/** Tipos das mensagens publicadas, na ordem. */
export async function tiposPublicados(): Promise<string[]> {
  const mensagens = await mensagensPublicadas()
  return mensagens.map((m) => m.tipo)
}

let sequencia = 0

/** Monta um comando da Saga como o OS Service o enviaria. */
export function comando(
  tipo: string,
  ordemServicoId: string,
  dados: Record<string, unknown> = {},
  sagaId: string = randomUUID()
): Mensagem {
  return {
    id: randomUUID(),
    tipo,
    versao: 1,
    origem: 'os',
    sagaId,
    ordemServicoId,
    ocorridoEm: new Date(Date.now() + sequencia++).toISOString(),
    dados,
  }
}

/** Entrega uma mensagem ao serviço, como faz o consumidor da fila. */
export async function receber(mensagem: Mensagem) {
  const processador = await app.container.make(ProcessadorDeMensagens)
  return processador.processar(mensagem)
}
