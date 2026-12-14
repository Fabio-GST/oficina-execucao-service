import type { Entidade } from '#shared/entities/entidade'
import type {
  ArmazemDeDocumentos,
  ChaveDeDocumento,
  Documento,
} from '#shared/use-cases/armazem-de-documentos'

/**
 * Base dos repositórios sobre o armazém de documentos, com **controle otimista
 * de concorrência**: guarda a versão com que cada agregado foi lido e só grava
 * se o documento continuar nela (ou se ainda não existir, para agregados
 * novos). Uma gravação concorrente falha com `ConflitoDeConcorrencia` em vez
 * de sobrescrever em silêncio, o que protege, por exemplo, o saldo do estoque.
 */
export abstract class RepositorioDeDocumentos<A extends Entidade> {
  private readonly versoes = new WeakMap<A, number>()

  protected constructor(protected readonly armazem: ArmazemDeDocumentos) {}

  protected abstract paraDocumento(agregado: A): Documento
  protected abstract paraDominio(documento: Documento): A

  /** Reconstitui o agregado e memoriza a versão lida. */
  protected reconstituir(documento: Documento): A {
    const agregado = this.paraDominio(documento)
    this.versoes.set(agregado, documento.versao ?? 0)
    return agregado
  }

  protected async carregar(chave: ChaveDeDocumento): Promise<A | null> {
    const documento = await this.armazem.obter(chave)
    return documento ? this.reconstituir(documento) : null
  }

  protected async gravar(agregado: A): Promise<void> {
    const lida = this.versoes.get(agregado)
    const versao = (lida ?? 0) + 1
    await this.armazem.transacionar([
      {
        tipo: 'gravar',
        documento: { ...this.paraDocumento(agregado), versao },
        condicao: lida === undefined ? { naoExiste: true } : { versao: lida },
      },
    ])
    this.versoes.set(agregado, versao)
  }
}
