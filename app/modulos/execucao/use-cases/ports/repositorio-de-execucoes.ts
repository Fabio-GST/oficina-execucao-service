import type { Execucao } from '../../entities/execucao.js'

export interface RepositorioDeExecucoes {
  salvar(execucao: Execucao): Promise<void>
  buscarPorOrdem(ordemServicoId: string): Promise<Execucao | null>
  /** Execuções ativas (na fila ou em andamento), na ordem de atendimento. */
  listarFila(): Promise<Execucao[]>
}
