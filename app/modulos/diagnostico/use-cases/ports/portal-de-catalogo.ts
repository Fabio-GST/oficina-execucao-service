/** Item do catálogo como o Diagnóstico precisa enxergar. */
export interface ItemDeCatalogo {
  id: string
  nome: string
  precoCentavos: number
  /** Serviços inativos não podem entrar em um diagnóstico; peças são sempre `true`. */
  ativo: boolean
}

/**
 * Porta para os contextos de Serviços e Estoque, implementada por um adaptador
 * anticorrupção. O Diagnóstico só conhece nome e preço vigentes.
 */
export interface PortalDeCatalogo {
  buscarServico(id: string): Promise<ItemDeCatalogo | null>
  buscarPeca(id: string): Promise<ItemDeCatalogo | null>
}
