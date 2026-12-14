import type { DiagnosticoDTO } from '../../use-cases/dtos.js'

/** Presenter: único ponto que conhece o formato JSON externo do recurso. */
export function apresentarDiagnostico(dto: DiagnosticoDTO) {
  return dto
}

export function apresentarDiagnosticos(dtos: DiagnosticoDTO[]) {
  return dtos.map(apresentarDiagnostico)
}
