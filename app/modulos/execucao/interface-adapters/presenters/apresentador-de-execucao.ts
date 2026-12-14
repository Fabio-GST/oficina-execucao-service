import type { ExecucaoDTO } from '../../use-cases/dtos.js'

/** Presenter: único ponto que conhece o formato JSON externo do recurso. */
export function apresentarExecucao(dto: ExecucaoDTO) {
  return dto
}

/** A fila inclui a posição de atendimento de cada execução. */
export function apresentarFila(dtos: ExecucaoDTO[]) {
  return dtos.map((dto, indice) => ({ posicao: indice + 1, ...dto }))
}
