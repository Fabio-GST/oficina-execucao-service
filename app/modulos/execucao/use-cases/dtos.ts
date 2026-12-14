import type { Execucao } from '../entities/execucao.js'

export interface ExecucaoDTO {
  id: string
  ordemServicoId: string
  prioridade: string
  status: string
  itens: { tipo: string; referenciaId: string; descricao: string; quantidade: number }[]
  enfileiradaEm: string
  iniciadaEm: string | null
  finalizadaEm: string | null
}

export function paraDTO(execucao: Execucao): ExecucaoDTO {
  return {
    id: execucao.id,
    ordemServicoId: execucao.ordemServicoId,
    prioridade: execucao.prioridade,
    status: execucao.status,
    itens: execucao.itens,
    enfileiradaEm: execucao.enfileiradaEm.toISOString(),
    iniciadaEm: execucao.iniciadaEm?.toISOString() ?? null,
    finalizadaEm: execucao.finalizadaEm?.toISOString() ?? null,
  }
}
