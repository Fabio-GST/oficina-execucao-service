import {
  ConflitoDeConcorrencia,
  type ArmazemDeDocumentos,
  type ChaveDeDocumento,
  type Documento,
  type OperacaoDeEscrita,
} from '#shared/use-cases/armazem-de-documentos'

const id = (chave: ChaveDeDocumento) => `${chave.pk}|${chave.sk}`
const comparar = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * Armazém de documentos em memória, com a mesma semântica do DynamoDB para o
 * que os repositórios usam: gravação condicional, transação atômica e consulta
 * ordenada por partição e por índice. Usado nos testes e no desenvolvimento
 * local sem infraestrutura.
 */
export class ArmazemEmMemoria implements ArmazemDeDocumentos {
  private readonly documentos = new Map<string, Documento>()

  async obter(chave: ChaveDeDocumento): Promise<Documento | null> {
    const documento = this.documentos.get(id(chave))
    return documento ? structuredClone(documento) : null
  }

  async obterVarios(chaves: ChaveDeDocumento[]): Promise<Documento[]> {
    const encontrados: Documento[] = []
    for (const chave of chaves) {
      const documento = await this.obter(chave)
      if (documento) encontrados.push(documento)
    }
    return encontrados
  }

  async consultarParticao(pk: string, prefixoSk = ''): Promise<Documento[]> {
    return [...this.documentos.values()]
      .filter((d) => d.pk === pk && d.sk.startsWith(prefixoSk))
      .sort((a, b) => comparar(a.sk, b.sk))
      .map((d) => structuredClone(d))
  }

  async consultarIndice(gsi1pk: string, limite?: number): Promise<Documento[]> {
    const encontrados = [...this.documentos.values()]
      .filter((d) => d.gsi1pk === gsi1pk)
      .sort((a, b) => comparar(a.gsi1sk ?? '', b.gsi1sk ?? ''))
      .map((d) => structuredClone(d))
    return limite === undefined ? encontrados : encontrados.slice(0, limite)
  }

  async transacionar(operacoes: OperacaoDeEscrita[]): Promise<void> {
    // Primeiro verifica todas as condições; só então aplica (tudo ou nada).
    for (const operacao of operacoes) {
      if (operacao.tipo !== 'gravar' || !operacao.condicao) continue
      const atual = this.documentos.get(id(operacao.documento))
      const atendida =
        'naoExiste' in operacao.condicao
          ? atual === undefined
          : atual?.versao === operacao.condicao.versao
      if (!atendida) throw new ConflitoDeConcorrencia()
    }
    for (const operacao of operacoes) {
      if (operacao.tipo === 'gravar') {
        this.documentos.set(id(operacao.documento), structuredClone(operacao.documento))
      } else {
        this.documentos.delete(id(operacao.chave))
      }
    }
  }

  /** Remove todos os documentos (isolamento entre testes). */
  limpar(): void {
    this.documentos.clear()
  }
}
