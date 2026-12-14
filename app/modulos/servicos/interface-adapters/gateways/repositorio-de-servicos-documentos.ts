import { Dinheiro } from '#shared/entities/objetos-de-valor/dinheiro'
import { RepositorioDeDocumentos } from '#shared/interface-adapters/repositorio-de-documentos'
import type { ArmazemDeDocumentos, Documento } from '#shared/use-cases/armazem-de-documentos'
import type { RepositorioDeServicos } from '../../use-cases/ports/repositorio-de-servicos.js'
import { Servico } from '../../entities/servico.js'

const INDICE = 'SERVICOS'
const chave = (id: string) => ({ pk: `SERVICO#${id}`, sk: 'DADOS' })

export class RepositorioDeServicosDocumentos
  extends RepositorioDeDocumentos<Servico>
  implements RepositorioDeServicos
{
  constructor(armazem: ArmazemDeDocumentos) {
    super(armazem)
  }

  protected paraDocumento(servico: Servico): Documento {
    return {
      ...chave(servico.id),
      gsi1pk: INDICE,
      gsi1sk: `${servico.nome.toLowerCase()}#${servico.id}`,
      id: servico.id,
      nome: servico.nome,
      descricao: servico.descricao,
      precoCentavos: servico.preco.centavos,
      ativo: servico.ativo,
      tempoEstimadoMinutos: servico.tempoEstimadoMinutos,
    }
  }

  protected paraDominio(documento: Documento): Servico {
    return Servico.reconstituir({
      id: documento.id as string,
      nome: documento.nome as string,
      descricao: documento.descricao as string | null,
      preco: Dinheiro.deCentavos(documento.precoCentavos as number),
      ativo: documento.ativo as boolean,
      tempoEstimadoMinutos: documento.tempoEstimadoMinutos as number | null,
    })
  }

  salvar(servico: Servico): Promise<void> {
    return this.gravar(servico)
  }

  buscarPorId(id: string): Promise<Servico | null> {
    return this.carregar(chave(id))
  }

  async buscarVarios(ids: string[]): Promise<Servico[]> {
    const documentos = await this.armazem.obterVarios(ids.map(chave))
    return documentos.map((d) => this.reconstituir(d))
  }

  async listar(): Promise<Servico[]> {
    const documentos = await this.armazem.consultarIndice(INDICE)
    return documentos.map((d) => this.reconstituir(d))
  }

  async remover(id: string): Promise<void> {
    await this.armazem.transacionar([{ tipo: 'remover', chave: chave(id) }])
  }
}
