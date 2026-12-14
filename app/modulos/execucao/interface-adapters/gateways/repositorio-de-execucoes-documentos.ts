import { RepositorioDeDocumentos } from '#shared/interface-adapters/repositorio-de-documentos'
import type { ArmazemDeDocumentos, Documento } from '#shared/use-cases/armazem-de-documentos'
import type { RepositorioDeExecucoes } from '../../use-cases/ports/repositorio-de-execucoes.js'
import { Execucao, type ItemDeExecucao, type StatusExecucao } from '../../entities/execucao.js'

const INDICE_DA_FILA = 'FILA_DE_EXECUCAO'
const chave = (ordemServicoId: string) => ({ pk: `OS#${ordemServicoId}`, sk: 'EXECUCAO' })

export class RepositorioDeExecucoesDocumentos
  extends RepositorioDeDocumentos<Execucao>
  implements RepositorioDeExecucoes
{
  constructor(armazem: ArmazemDeDocumentos) {
    super(armazem)
  }

  protected paraDocumento(execucao: Execucao): Documento {
    return {
      ...chave(execucao.ordemServicoId),
      // Só as execuções ativas aparecem no índice da fila (índice esparso).
      ...(execucao.ativa ? { gsi1pk: INDICE_DA_FILA, gsi1sk: execucao.ordemNaFila } : {}),
      id: execucao.id,
      ordemServicoId: execucao.ordemServicoId,
      sagaId: execucao.sagaId,
      prioridade: execucao.prioridade,
      itens: execucao.itens,
      status: execucao.status,
      enfileiradaEm: execucao.enfileiradaEm.toISOString(),
      iniciadaEm: execucao.iniciadaEm?.toISOString() ?? null,
      finalizadaEm: execucao.finalizadaEm?.toISOString() ?? null,
    }
  }

  protected paraDominio(documento: Documento): Execucao {
    const data = (valor: unknown) => (valor ? new Date(valor as string) : null)
    return Execucao.reconstituir({
      id: documento.id as string,
      ordemServicoId: documento.ordemServicoId as string,
      sagaId: documento.sagaId as string,
      prioridade: documento.prioridade as string,
      itens: documento.itens as ItemDeExecucao[],
      status: documento.status as StatusExecucao,
      enfileiradaEm: new Date(documento.enfileiradaEm as string),
      iniciadaEm: data(documento.iniciadaEm),
      finalizadaEm: data(documento.finalizadaEm),
    })
  }

  salvar(execucao: Execucao): Promise<void> {
    return this.gravar(execucao)
  }

  buscarPorOrdem(ordemServicoId: string): Promise<Execucao | null> {
    return this.carregar(chave(ordemServicoId))
  }

  async listarFila(): Promise<Execucao[]> {
    const documentos = await this.armazem.consultarIndice(INDICE_DA_FILA)
    return documentos.map((d) => this.reconstituir(d))
  }
}
