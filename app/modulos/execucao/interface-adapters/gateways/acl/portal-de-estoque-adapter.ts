import { coletarEventosDe } from '#shared/use-cases/coletor-de-eventos'
import { RecursoNaoEncontrado } from '#shared/entities/erros'
import type { RepositorioDePecas } from '#modulos/estoque/use-cases/ports/repositorio-de-pecas'
import type { Peca } from '#modulos/estoque/entities/peca'
import type { PecaDaExecucao } from '../../../entities/execucao.js'
import type {
  PecaIndisponivel,
  PortalDeEstoque,
} from '../../../use-cases/ports/portal-de-estoque.js'

/**
 * Adaptador anticorrupção para o contexto de Estoque. Opera sobre o agregado
 * `Peca` pelo repositório do próprio Estoque, de modo que as regras de saldo e
 * os eventos (como estoque abaixo do mínimo) continuam valendo.
 */
export class PortalDeEstoqueAdapter implements PortalDeEstoque {
  constructor(private readonly pecas: RepositorioDePecas) {}

  async reservarTodas(solicitadas: PecaDaExecucao[]): Promise<PecaIndisponivel[]> {
    const encontradas = await this.carregar(solicitadas)

    const indisponiveis: PecaIndisponivel[] = []
    for (const solicitada of solicitadas) {
      const disponivel = encontradas.get(solicitada.pecaId)?.quantidadeEstoque.valor ?? 0
      if (disponivel < solicitada.quantidade) {
        indisponiveis.push({
          referenciaId: solicitada.pecaId,
          descricao: solicitada.descricao,
          solicitada: solicitada.quantidade,
          disponivel,
        })
      }
    }
    if (indisponiveis.length > 0) return indisponiveis

    await this.aplicar(solicitadas, encontradas, (peca, quantidade) => peca.reservar(quantidade))
    return []
  }

  async liberar(pecas: PecaDaExecucao[]): Promise<void> {
    const encontradas = await this.carregar(pecas)
    await this.aplicar(pecas, encontradas, (peca, quantidade) => peca.liberarReserva(quantidade))
  }

  async utilizar(pecas: PecaDaExecucao[]): Promise<void> {
    const encontradas = await this.carregar(pecas)
    await this.aplicar(pecas, encontradas, (peca, quantidade) => peca.utilizar(quantidade))
  }

  private async carregar(pecas: PecaDaExecucao[]): Promise<Map<string, Peca>> {
    const encontradas = await this.pecas.buscarVarias(pecas.map((p) => p.pecaId))
    return new Map(encontradas.map((peca) => [peca.id, peca]))
  }

  private async aplicar(
    pecas: PecaDaExecucao[],
    encontradas: Map<string, Peca>,
    operacao: (peca: Peca, quantidade: number) => void
  ): Promise<void> {
    for (const solicitada of pecas) {
      const peca = encontradas.get(solicitada.pecaId)
      if (!peca) throw new RecursoNaoEncontrado('Peça', solicitada.pecaId)
      operacao(peca, solicitada.quantidade)
      await this.pecas.salvar(peca)
      await coletarEventosDe(peca)
    }
  }
}
