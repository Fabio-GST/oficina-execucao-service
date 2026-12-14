import type { ApplicationService } from '@adonisjs/core/types'
import {
  ArmazemTransacional,
  UnidadeDeTrabalhoDeDocumentos,
} from '#shared/frameworks-drivers/armazem/unidade-de-trabalho-de-documentos'
import { CaixaDeSaidaDocumentos } from '#shared/interface-adapters/caixa-de-saida-documentos'
import { RepositorioDeServicosDocumentos } from '#modulos/servicos/interface-adapters/gateways/repositorio-de-servicos-documentos'
import { RepositorioDePecasDocumentos } from '#modulos/estoque/interface-adapters/gateways/repositorio-de-pecas-documentos'
import { RepositorioDeDiagnosticosDocumentos } from '../interface-adapters/gateways/repositorio-de-diagnosticos-documentos.js'
import { PortalDeCatalogoAdapter } from '../interface-adapters/gateways/acl/portal-de-catalogo-adapter.js'
import { AbrirDiagnostico, CancelarDiagnostico } from '../use-cases/comandos-da-saga.js'
import {
  AdicionarItemAoDiagnostico,
  AssumirDiagnostico,
  ConcluirDiagnostico,
  RegistrarFalhaNoDiagnostico,
  RemoverItemDoDiagnostico,
} from '../use-cases/atendimento.js'
import { ListarDiagnosticos, ObterDiagnostico } from '../use-cases/consultas.js'

/** Composition root do módulo: registra adaptadores e casos de uso no container. */
export function registrarDiagnostico(app: ApplicationService) {
  const c = app.container
  c.singleton(
    RepositorioDeDiagnosticosDocumentos,
    async (r) => new RepositorioDeDiagnosticosDocumentos(await r.make(ArmazemTransacional))
  )
  c.singleton(
    PortalDeCatalogoAdapter,
    async (r) =>
      new PortalDeCatalogoAdapter(
        await r.make(RepositorioDeServicosDocumentos),
        await r.make(RepositorioDePecasDocumentos)
      )
  )

  const repositorio = RepositorioDeDiagnosticosDocumentos
  c.bind(AbrirDiagnostico, async (r) => new AbrirDiagnostico(await r.make(repositorio)))
  c.bind(ListarDiagnosticos, async (r) => new ListarDiagnosticos(await r.make(repositorio)))
  c.bind(ObterDiagnostico, async (r) => new ObterDiagnostico(await r.make(repositorio)))
  c.bind(
    RemoverItemDoDiagnostico,
    async (r) => new RemoverItemDoDiagnostico(await r.make(repositorio))
  )
  c.bind(
    AdicionarItemAoDiagnostico,
    async (r) =>
      new AdicionarItemAoDiagnostico(
        await r.make(repositorio),
        await r.make(PortalDeCatalogoAdapter)
      )
  )

  // Casos de uso que alteram o diagnóstico e publicam mensagem na mesma transação.
  for (const CasoDeUso of [
    CancelarDiagnostico,
    AssumirDiagnostico,
    ConcluirDiagnostico,
    RegistrarFalhaNoDiagnostico,
  ]) {
    c.bind(
      CasoDeUso,
      async (r) =>
        new CasoDeUso(
          await r.make(repositorio),
          await r.make(CaixaDeSaidaDocumentos),
          await r.make(UnidadeDeTrabalhoDeDocumentos)
        ) as never
    )
  }
}
