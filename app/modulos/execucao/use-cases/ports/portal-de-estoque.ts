import type { PecaDaExecucao } from '../../entities/execucao.js'

export interface PecaIndisponivel {
  referenciaId: string
  descricao: string
  solicitada: number
  disponivel: number
}

/**
 * Porta para o contexto de Estoque, implementada por um adaptador
 * anticorrupção. As três operações participam da Unidade de Trabalho ativa.
 */
export interface PortalDeEstoque {
  /**
   * Reserva todas as peças ou nenhuma. Devolve a lista das indisponíveis
   * (vazia quando a reserva foi feita).
   */
  reservarTodas(pecas: PecaDaExecucao[]): Promise<PecaIndisponivel[]>
  /** Devolve ao disponível as peças reservadas. */
  liberar(pecas: PecaDaExecucao[]): Promise<void>
  /** Baixa definitiva das peças reservadas. */
  utilizar(pecas: PecaDaExecucao[]): Promise<void>
}
