import type { RepositorioDeServicos } from '#modulos/servicos/use-cases/ports/repositorio-de-servicos'
import type { RepositorioDePecas } from '#modulos/estoque/use-cases/ports/repositorio-de-pecas'
import type {
  ItemDeCatalogo,
  PortalDeCatalogo,
} from '../../../use-cases/ports/portal-de-catalogo.js'

/**
 * Adaptador anticorrupção: traduz Serviço e Peça para a visão de catálogo do
 * Diagnóstico, sem expor os agregados dos outros contextos.
 */
export class PortalDeCatalogoAdapter implements PortalDeCatalogo {
  constructor(
    private readonly servicos: RepositorioDeServicos,
    private readonly pecas: RepositorioDePecas
  ) {}

  async buscarServico(id: string): Promise<ItemDeCatalogo | null> {
    const servico = await this.servicos.buscarPorId(id)
    return servico
      ? {
          id: servico.id,
          nome: servico.nome,
          precoCentavos: servico.preco.centavos,
          ativo: servico.ativo,
        }
      : null
  }

  async buscarPeca(id: string): Promise<ItemDeCatalogo | null> {
    const peca = await this.pecas.buscarPorId(id)
    return peca
      ? { id: peca.id, nome: peca.nome, precoCentavos: peca.preco.centavos, ativo: true }
      : null
  }
}
