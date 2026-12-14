import type { CasoDeUso } from '#shared/use-cases/caso-de-uso'
import { RecursoNaoEncontrado } from '#shared/entities/erros'
import { StatusDiagnostico } from '../entities/diagnostico.js'
import type { RepositorioDeDiagnosticos } from './ports/repositorio-de-diagnosticos.js'
import { paraDTO, type DiagnosticoDTO } from './dtos.js'

/**
 * Lista os diagnósticos de um status. Sem filtro, devolve o trabalho pendente
 * do mecânico: os abertos e os em andamento.
 */
export class ListarDiagnosticos implements CasoDeUso<
  StatusDiagnostico | undefined,
  DiagnosticoDTO[]
> {
  constructor(private readonly repositorio: RepositorioDeDiagnosticos) {}

  async executar(status?: StatusDiagnostico): Promise<DiagnosticoDTO[]> {
    const filtros = status ? [status] : [StatusDiagnostico.EM_ANDAMENTO, StatusDiagnostico.ABERTO]
    const listas = await Promise.all(filtros.map((s) => this.repositorio.listarPorStatus(s)))
    return listas.flat().map(paraDTO)
  }
}

/** Diagnóstico vigente (revisão mais recente) de uma Ordem de Serviço. */
export class ObterDiagnostico implements CasoDeUso<string, DiagnosticoDTO> {
  constructor(private readonly repositorio: RepositorioDeDiagnosticos) {}

  async executar(ordemServicoId: string): Promise<DiagnosticoDTO> {
    const diagnostico = await this.repositorio.buscarMaisRecente(ordemServicoId)
    if (!diagnostico) {
      throw new RecursoNaoEncontrado('Diagnóstico da Ordem de Serviço', ordemServicoId)
    }
    return paraDTO(diagnostico)
  }
}
