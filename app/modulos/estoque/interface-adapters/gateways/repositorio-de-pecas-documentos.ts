import { Dinheiro } from '#shared/entities/objetos-de-valor/dinheiro'
import { RepositorioDeDocumentos } from '#shared/interface-adapters/repositorio-de-documentos'
import type { ArmazemDeDocumentos, Documento } from '#shared/use-cases/armazem-de-documentos'
import type { RepositorioDePecas } from '../../use-cases/ports/repositorio-de-pecas.js'
import { Peca } from '../../entities/peca.js'
import { QuantidadeEstoque } from '../../entities/objetos-de-valor/quantidade-estoque.js'

const INDICE = 'PECAS'
const chave = (id: string) => ({ pk: `PECA#${id}`, sk: 'DADOS' })

export class RepositorioDePecasDocumentos
  extends RepositorioDeDocumentos<Peca>
  implements RepositorioDePecas
{
  constructor(armazem: ArmazemDeDocumentos) {
    super(armazem)
  }

  protected paraDocumento(peca: Peca): Documento {
    return {
      ...chave(peca.id),
      gsi1pk: INDICE,
      gsi1sk: `${peca.nome.toLowerCase()}#${peca.id}`,
      id: peca.id,
      nome: peca.nome,
      descricao: peca.descricao,
      precoCentavos: peca.preco.centavos,
      quantidadeEstoque: peca.quantidadeEstoque.valor,
      quantidadeReservada: peca.quantidadeReservada,
      estoqueMinimo: peca.estoqueMinimo,
    }
  }

  protected paraDominio(documento: Documento): Peca {
    return Peca.reconstituir({
      id: documento.id as string,
      nome: documento.nome as string,
      descricao: documento.descricao as string | null,
      preco: Dinheiro.deCentavos(documento.precoCentavos as number),
      quantidadeEstoque: QuantidadeEstoque.criar(documento.quantidadeEstoque as number),
      quantidadeReservada: documento.quantidadeReservada as number,
      estoqueMinimo: documento.estoqueMinimo as number,
    })
  }

  salvar(peca: Peca): Promise<void> {
    return this.gravar(peca)
  }

  buscarPorId(id: string): Promise<Peca | null> {
    return this.carregar(chave(id))
  }

  async buscarVarias(ids: string[]): Promise<Peca[]> {
    const documentos = await this.armazem.obterVarios(ids.map(chave))
    return documentos.map((d) => this.reconstituir(d))
  }

  async listar(): Promise<Peca[]> {
    const documentos = await this.armazem.consultarIndice(INDICE)
    return documentos.map((d) => this.reconstituir(d))
  }

  async remover(id: string): Promise<void> {
    await this.armazem.transacionar([{ tipo: 'remover', chave: chave(id) }])
  }
}
