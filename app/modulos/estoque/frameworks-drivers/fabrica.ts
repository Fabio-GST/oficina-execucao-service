import type { ApplicationService } from '@adonisjs/core/types'
import {
  ArmazemTransacional,
  UnidadeDeTrabalhoDeDocumentos,
} from '#shared/frameworks-drivers/armazem/unidade-de-trabalho-de-documentos'
import { RepositorioDePecasDocumentos } from '../interface-adapters/gateways/repositorio-de-pecas-documentos.js'
import { RepositorioDeSolicitacoesCompraDocumentos } from '../interface-adapters/gateways/repositorio-de-solicitacoes-compra-documentos.js'
import { CriarPeca } from '../use-cases/criar-peca.js'
import { AtualizarPeca } from '../use-cases/atualizar-peca.js'
import { AjustarEstoque } from '../use-cases/ajustar-estoque.js'
import { ReservarPeca } from '../use-cases/reservar-peca.js'
import { LiberarReservaDePeca } from '../use-cases/liberar-reserva-de-peca.js'
import { UtilizarPeca } from '../use-cases/utilizar-peca.js'
import { DefinirEstoqueMinimo } from '../use-cases/definir-estoque-minimo.js'
import { ObterPeca } from '../use-cases/obter-peca.js'
import { ListarPecas } from '../use-cases/listar-pecas.js'
import { RemoverPeca } from '../use-cases/remover-peca.js'
import { SolicitarCompra } from '../use-cases/solicitar-compra.js'
import { ReceberCompra } from '../use-cases/receber-compra.js'

/** Composition root do módulo: registra adaptadores e casos de uso no container. */
export function registrarEstoque(app: ApplicationService) {
  const c = app.container
  c.singleton(
    RepositorioDePecasDocumentos,
    async (r) => new RepositorioDePecasDocumentos(await r.make(ArmazemTransacional))
  )
  c.singleton(
    RepositorioDeSolicitacoesCompraDocumentos,
    async (r) => new RepositorioDeSolicitacoesCompraDocumentos(await r.make(ArmazemTransacional))
  )

  c.bind(CriarPeca, async (r) => new CriarPeca(await r.make(RepositorioDePecasDocumentos)))
  c.bind(AtualizarPeca, async (r) => new AtualizarPeca(await r.make(RepositorioDePecasDocumentos)))
  c.bind(
    AjustarEstoque,
    async (r) => new AjustarEstoque(await r.make(RepositorioDePecasDocumentos))
  )
  c.bind(ReservarPeca, async (r) => new ReservarPeca(await r.make(RepositorioDePecasDocumentos)))
  c.bind(
    LiberarReservaDePeca,
    async (r) => new LiberarReservaDePeca(await r.make(RepositorioDePecasDocumentos))
  )
  c.bind(UtilizarPeca, async (r) => new UtilizarPeca(await r.make(RepositorioDePecasDocumentos)))
  c.bind(
    DefinirEstoqueMinimo,
    async (r) => new DefinirEstoqueMinimo(await r.make(RepositorioDePecasDocumentos))
  )
  c.bind(
    SolicitarCompra,
    async (r) =>
      new SolicitarCompra(
        await r.make(RepositorioDeSolicitacoesCompraDocumentos),
        await r.make(RepositorioDePecasDocumentos)
      )
  )
  c.bind(
    ReceberCompra,
    async (r) =>
      new ReceberCompra(
        await r.make(RepositorioDeSolicitacoesCompraDocumentos),
        await r.make(RepositorioDePecasDocumentos),
        await r.make(UnidadeDeTrabalhoDeDocumentos)
      )
  )
  c.bind(ObterPeca, async (r) => new ObterPeca(await r.make(RepositorioDePecasDocumentos)))
  c.bind(ListarPecas, async (r) => new ListarPecas(await r.make(RepositorioDePecasDocumentos)))
  c.bind(RemoverPeca, async (r) => new RemoverPeca(await r.make(RepositorioDePecasDocumentos)))
}
