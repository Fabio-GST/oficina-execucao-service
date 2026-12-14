import type { CasoDeUso } from '#shared/use-cases/caso-de-uso'
import type { CaixaDeSaida } from '#shared/use-cases/caixa-de-saida'
import type { UnidadeDeTrabalho } from '#shared/use-cases/unidade-de-trabalho'
import { criarMensagem, type ContextoDaSaga } from '#shared/use-cases/mensagem'
import { Execucao, StatusExecucao, type ItemDeExecucao } from '../entities/execucao.js'
import type { RepositorioDeExecucoes } from './ports/repositorio-de-execucoes.js'
import type { PortalDeEstoque } from './ports/portal-de-estoque.js'

export interface EntradaReservarEEnfileirar {
  contexto: ContextoDaSaga
  prioridade: string
  itens: ItemDeExecucao[]
}

/**
 * Comando `ReservarPecasEEnfileirar` da Saga. Em uma única transação: reserva
 * todas as peças e coloca a OS na fila, respondendo `ExecucaoEnfileirada`; ou,
 * se faltar alguma peça, não reserva nada e responde `ReservaDePecasFalhou`,
 * o que leva o orquestrador a compensar (estorno do pagamento).
 *
 * Reenviado para uma OS que já está na fila, apenas repete a confirmação, sem
 * reservar de novo.
 */
export class ReservarPecasEEnfileirar implements CasoDeUso<EntradaReservarEEnfileirar, void> {
  constructor(
    private readonly repositorio: RepositorioDeExecucoes,
    private readonly estoque: PortalDeEstoque,
    private readonly caixaDeSaida: CaixaDeSaida,
    private readonly unidadeDeTrabalho: UnidadeDeTrabalho
  ) {}

  async executar(entrada: EntradaReservarEEnfileirar): Promise<void> {
    const { contexto } = entrada
    await this.unidadeDeTrabalho.executar(async () => {
      const existente = await this.repositorio.buscarPorOrdem(contexto.ordemServicoId)
      if (existente?.ativa) {
        await this.confirmar(contexto, existente)
        return
      }

      // Uma execução cancelada por compensação volta à fila com os novos itens.
      let execucao: Execucao
      if (existente) {
        existente.reenfileirar({ prioridade: entrada.prioridade, itens: entrada.itens })
        execucao = existente
      } else {
        execucao = Execucao.enfileirar({
          ordemServicoId: contexto.ordemServicoId,
          sagaId: contexto.sagaId,
          prioridade: entrada.prioridade,
          itens: entrada.itens,
        })
      }

      const pecasIndisponiveis = await this.estoque.reservarTodas(execucao.pecas)
      if (pecasIndisponiveis.length > 0) {
        await this.caixaDeSaida.registrar(
          criarMensagem('ReservaDePecasFalhou', contexto, { pecasIndisponiveis })
        )
        return
      }

      await this.repositorio.salvar(execucao)
      await this.confirmar(contexto, execucao)
    })
  }

  private async confirmar(contexto: ContextoDaSaga, execucao: Execucao): Promise<void> {
    const fila = await this.repositorio.listarFila()
    const aFrente = fila.filter(
      (outra) =>
        outra.status === StatusExecucao.NA_FILA &&
        outra.id !== execucao.id &&
        outra.ordemNaFila < execucao.ordemNaFila
    ).length
    await this.caixaDeSaida.registrar(
      criarMensagem('ExecucaoEnfileirada', contexto, { posicaoNaFila: aFrente + 1 })
    )
  }
}

/**
 * Comando `LiberarReservas` da Saga (compensação): devolve as peças ao estoque
 * e retira a OS da fila. Confirma com `ReservasLiberadas` mesmo que não haja
 * execução ativa, para o orquestrador poder seguir.
 */
export class LiberarReservas implements CasoDeUso<{ contexto: ContextoDaSaga }, void> {
  constructor(
    private readonly repositorio: RepositorioDeExecucoes,
    private readonly estoque: PortalDeEstoque,
    private readonly caixaDeSaida: CaixaDeSaida,
    private readonly unidadeDeTrabalho: UnidadeDeTrabalho
  ) {}

  async executar({ contexto }: { contexto: ContextoDaSaga }): Promise<void> {
    await this.unidadeDeTrabalho.executar(async () => {
      const execucao = await this.repositorio.buscarPorOrdem(contexto.ordemServicoId)
      if (execucao?.ativa) {
        await this.estoque.liberar(execucao.pecas)
        execucao.cancelar()
        await this.repositorio.salvar(execucao)
      }
      await this.caixaDeSaida.registrar(criarMensagem('ReservasLiberadas', contexto, {}))
    })
  }
}
