import vine from '@vinejs/vine'

const tipoDeItem = vine.enum(['SERVICO', 'PECA'] as const)

export const adicionarItemValidator = vine.compile(
  vine.object({
    tipo: tipoDeItem,
    referenciaId: vine.string().uuid(),
    quantidade: vine.number().withoutDecimals().min(1),
  })
)

export const removerItemValidator = vine.compile(
  vine.object({
    tipo: tipoDeItem,
    referenciaId: vine.string().uuid(),
  })
)

export const concluirDiagnosticoValidator = vine.compile(
  vine.object({
    observacoes: vine.string().trim().maxLength(1000).nullable().optional(),
  })
)

export const registrarFalhaValidator = vine.compile(
  vine.object({
    motivo: vine.string().trim().minLength(3).maxLength(500),
  })
)

export const listarDiagnosticosValidator = vine.compile(
  vine.object({
    status: vine
      .enum(['ABERTO', 'EM_ANDAMENTO', 'CONCLUIDO', 'FALHOU', 'CANCELADO'] as const)
      .optional(),
  })
)
