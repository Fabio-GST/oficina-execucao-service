import { DateTime } from 'luxon'
import { RepositorioDeDocumentos } from '#shared/interface-adapters/repositorio-de-documentos'
import type { ArmazemDeDocumentos, Documento } from '#shared/use-cases/armazem-de-documentos'
import type { RepositorioDeSolicitacoesCompra } from '../../use-cases/ports/repositorio-de-solicitacoes-compra.js'
import { SolicitacaoDeCompra, StatusSolicitacao } from '../../entities/solicitacao-de-compra.js'

const INDICE = 'COMPRAS'
const chave = (id: string) => ({ pk: `COMPRA#${id}`, sk: 'DADOS' })

export class RepositorioDeSolicitacoesCompraDocumentos
  extends RepositorioDeDocumentos<SolicitacaoDeCompra>
  implements RepositorioDeSolicitacoesCompra
{
  constructor(armazem: ArmazemDeDocumentos) {
    super(armazem)
  }

  protected paraDocumento(solicitacao: SolicitacaoDeCompra): Documento {
    const criadaEm = solicitacao.criadaEm.toUTC().toISO()!
    return {
      ...chave(solicitacao.id),
      gsi1pk: INDICE,
      gsi1sk: `${criadaEm}#${solicitacao.id}`,
      id: solicitacao.id,
      pecaId: solicitacao.pecaId,
      quantidade: solicitacao.quantidade,
      status: solicitacao.status,
      criadaEm,
      recebidaEm: solicitacao.recebidaEm?.toUTC().toISO() ?? null,
    }
  }

  protected paraDominio(documento: Documento): SolicitacaoDeCompra {
    const recebidaEm = documento.recebidaEm as string | null
    return SolicitacaoDeCompra.reconstituir({
      id: documento.id as string,
      pecaId: documento.pecaId as string,
      quantidade: documento.quantidade as number,
      status: documento.status as StatusSolicitacao,
      criadaEm: DateTime.fromISO(documento.criadaEm as string, { zone: 'utc' }),
      recebidaEm: recebidaEm ? DateTime.fromISO(recebidaEm, { zone: 'utc' }) : null,
    })
  }

  salvar(solicitacao: SolicitacaoDeCompra): Promise<void> {
    return this.gravar(solicitacao)
  }

  buscarPorId(id: string): Promise<SolicitacaoDeCompra | null> {
    return this.carregar(chave(id))
  }

  async listar(): Promise<SolicitacaoDeCompra[]> {
    const documentos = await this.armazem.consultarIndice(INDICE)
    return documentos.map((d) => this.reconstituir(d))
  }
}
