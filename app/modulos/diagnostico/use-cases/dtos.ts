import type { ItemDeContrato } from '#shared/use-cases/mensagem'
import type { Diagnostico, ItemDeDiagnostico } from '../entities/diagnostico.js'

export interface DiagnosticoDTO {
  id: string
  ordemServicoId: string
  revisao: number
  prioridade: string
  status: string
  veiculo: { placa: string; marca: string; modelo: string; ano: number }
  descricaoDoProblema: string
  itens: {
    tipo: string
    referenciaId: string
    descricao: string
    precoUnitario: number
    quantidade: number
  }[]
  total: number
  observacoes: string | null
  motivoDaFalha: string | null
  abertoEm: string
  encerradoEm: string | null
}

export function paraDTO(diagnostico: Diagnostico): DiagnosticoDTO {
  return {
    id: diagnostico.id,
    ordemServicoId: diagnostico.ordemServicoId,
    revisao: diagnostico.revisao,
    prioridade: diagnostico.prioridade,
    status: diagnostico.status,
    veiculo: diagnostico.veiculo,
    descricaoDoProblema: diagnostico.descricaoDoProblema,
    itens: diagnostico.itens.map((item) => ({
      tipo: item.tipo,
      referenciaId: item.referenciaId,
      descricao: item.descricao,
      precoUnitario: item.precoUnitario.reais,
      quantidade: item.quantidade,
    })),
    total: diagnostico.total.reais,
    observacoes: diagnostico.observacoes,
    motivoDaFalha: diagnostico.motivoDaFalha,
    abertoEm: diagnostico.abertoEm.toISOString(),
    encerradoEm: diagnostico.encerradoEm?.toISOString() ?? null,
  }
}

/** Converte o item para o formato dos contratos de mensagens (centavos). */
export function paraItemDeContrato(item: ItemDeDiagnostico): ItemDeContrato {
  return {
    tipo: item.tipo,
    referenciaId: item.referenciaId,
    descricao: item.descricao,
    precoUnitarioCentavos: item.precoUnitario.centavos,
    quantidade: item.quantidade,
  }
}
