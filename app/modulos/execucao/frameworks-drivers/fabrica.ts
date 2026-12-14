import type { ApplicationService } from '@adonisjs/core/types'
import {
  ArmazemTransacional,
  UnidadeDeTrabalhoDeDocumentos,
} from '#shared/frameworks-drivers/armazem/unidade-de-trabalho-de-documentos'
import { CaixaDeSaidaDocumentos } from '#shared/interface-adapters/caixa-de-saida-documentos'
import { RepositorioDePecasDocumentos } from '#modulos/estoque/interface-adapters/gateways/repositorio-de-pecas-documentos'
import { RepositorioDeExecucoesDocumentos } from '../interface-adapters/gateways/repositorio-de-execucoes-documentos.js'
import { PortalDeEstoqueAdapter } from '../interface-adapters/gateways/acl/portal-de-estoque-adapter.js'
import { LiberarReservas, ReservarPecasEEnfileirar } from '../use-cases/comandos-da-saga.js'
import {
  FinalizarExecucao,
  IniciarExecucao,
  ListarFila,
  ObterExecucao,
} from '../use-cases/oficina.js'

/** Composition root do módulo: registra adaptadores e casos de uso no container. */
export function registrarExecucao(app: ApplicationService) {
  const c = app.container
  c.singleton(
    RepositorioDeExecucoesDocumentos,
    async (r) => new RepositorioDeExecucoesDocumentos(await r.make(ArmazemTransacional))
  )
  c.singleton(
    PortalDeEstoqueAdapter,
    async (r) => new PortalDeEstoqueAdapter(await r.make(RepositorioDePecasDocumentos))
  )

  const repositorio = RepositorioDeExecucoesDocumentos
  c.bind(ListarFila, async (r) => new ListarFila(await r.make(repositorio)))
  c.bind(ObterExecucao, async (r) => new ObterExecucao(await r.make(repositorio)))
  c.bind(
    IniciarExecucao,
    async (r) =>
      new IniciarExecucao(
        await r.make(repositorio),
        await r.make(CaixaDeSaidaDocumentos),
        await r.make(UnidadeDeTrabalhoDeDocumentos)
      )
  )

  // Casos de uso que mexem no estoque e publicam mensagem na mesma transação.
  for (const CasoDeUso of [ReservarPecasEEnfileirar, LiberarReservas, FinalizarExecucao]) {
    c.bind(
      CasoDeUso,
      async (r) =>
        new CasoDeUso(
          await r.make(repositorio),
          await r.make(PortalDeEstoqueAdapter),
          await r.make(CaixaDeSaidaDocumentos),
          await r.make(UnidadeDeTrabalhoDeDocumentos)
        ) as never
    )
  }
}
