import { Dinheiro } from '#shared/entities/objetos-de-valor/dinheiro'
import { RepositorioDeDocumentos } from '#shared/interface-adapters/repositorio-de-documentos'
import type { ArmazemDeDocumentos, Documento } from '#shared/use-cases/armazem-de-documentos'
import type { RepositorioDeDiagnosticos } from '../../use-cases/ports/repositorio-de-diagnosticos.js'
import {
  Diagnostico,
  type StatusDiagnostico,
  type TipoDeItem,
  type VeiculoEmDiagnostico,
} from '../../entities/diagnostico.js'

const PREFIXO = 'DIAGNOSTICO#'
const particao = (ordemServicoId: string) => `OS#${ordemServicoId}`
/** Revisão com zeros à esquerda para ordenar corretamente como texto. */
const chave = (ordemServicoId: string, revisao: number) => ({
  pk: particao(ordemServicoId),
  sk: `${PREFIXO}${String(revisao).padStart(4, '0')}`,
})
const indice = (status: StatusDiagnostico) => `DIAGNOSTICOS#${status}`

interface ItemPersistido {
  tipo: TipoDeItem
  referenciaId: string
  descricao: string
  precoUnitarioCentavos: number
  quantidade: number
}

export class RepositorioDeDiagnosticosDocumentos
  extends RepositorioDeDocumentos<Diagnostico>
  implements RepositorioDeDiagnosticos
{
  constructor(armazem: ArmazemDeDocumentos) {
    super(armazem)
  }

  protected paraDocumento(diagnostico: Diagnostico): Documento {
    const abertoEm = diagnostico.abertoEm.toISOString()
    return {
      ...chave(diagnostico.ordemServicoId, diagnostico.revisao),
      gsi1pk: indice(diagnostico.status),
      gsi1sk: `${abertoEm}#${diagnostico.id}`,
      id: diagnostico.id,
      ordemServicoId: diagnostico.ordemServicoId,
      sagaId: diagnostico.sagaId,
      revisao: diagnostico.revisao,
      prioridade: diagnostico.prioridade,
      veiculo: diagnostico.veiculo,
      descricaoDoProblema: diagnostico.descricaoDoProblema,
      status: diagnostico.status,
      itens: diagnostico.itens.map((item): ItemPersistido => ({
        tipo: item.tipo,
        referenciaId: item.referenciaId,
        descricao: item.descricao,
        precoUnitarioCentavos: item.precoUnitario.centavos,
        quantidade: item.quantidade,
      })),
      observacoes: diagnostico.observacoes,
      motivoDaFalha: diagnostico.motivoDaFalha,
      abertoEm,
      encerradoEm: diagnostico.encerradoEm?.toISOString() ?? null,
    }
  }

  protected paraDominio(documento: Documento): Diagnostico {
    const encerradoEm = documento.encerradoEm as string | null
    return Diagnostico.reconstituir({
      id: documento.id as string,
      ordemServicoId: documento.ordemServicoId as string,
      sagaId: documento.sagaId as string,
      revisao: documento.revisao as number,
      prioridade: documento.prioridade as string,
      veiculo: documento.veiculo as VeiculoEmDiagnostico,
      descricaoDoProblema: documento.descricaoDoProblema as string,
      status: documento.status as StatusDiagnostico,
      itens: (documento.itens as ItemPersistido[]).map((item) => ({
        tipo: item.tipo,
        referenciaId: item.referenciaId,
        descricao: item.descricao,
        precoUnitario: Dinheiro.deCentavos(item.precoUnitarioCentavos),
        quantidade: item.quantidade,
      })),
      observacoes: documento.observacoes as string | null,
      motivoDaFalha: documento.motivoDaFalha as string | null,
      abertoEm: new Date(documento.abertoEm as string),
      encerradoEm: encerradoEm ? new Date(encerradoEm) : null,
    })
  }

  salvar(diagnostico: Diagnostico): Promise<void> {
    return this.gravar(diagnostico)
  }

  buscar(ordemServicoId: string, revisao: number): Promise<Diagnostico | null> {
    return this.carregar(chave(ordemServicoId, revisao))
  }

  async buscarMaisRecente(ordemServicoId: string): Promise<Diagnostico | null> {
    const documentos = await this.armazem.consultarParticao(particao(ordemServicoId), PREFIXO)
    const ultimo = documentos.at(-1)
    // Relê pela chave para enxergar escritas pendentes da Unidade de Trabalho.
    return ultimo ? this.carregar({ pk: ultimo.pk, sk: ultimo.sk }) : null
  }

  async listarPorStatus(status: StatusDiagnostico): Promise<Diagnostico[]> {
    const documentos = await this.armazem.consultarIndice(indice(status))
    return documentos.map((d) => this.reconstituir(d))
  }
}
