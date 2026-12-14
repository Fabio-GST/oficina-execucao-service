import type { Diagnostico, StatusDiagnostico } from '../../entities/diagnostico.js'

export interface RepositorioDeDiagnosticos {
  salvar(diagnostico: Diagnostico): Promise<void>
  buscar(ordemServicoId: string, revisao: number): Promise<Diagnostico | null>
  /** A revisão mais recente da Ordem de Serviço. */
  buscarMaisRecente(ordemServicoId: string): Promise<Diagnostico | null>
  /** Diagnósticos no status informado, do mais antigo para o mais novo. */
  listarPorStatus(status: StatusDiagnostico): Promise<Diagnostico[]>
}
