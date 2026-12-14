import { AsyncLocalStorage } from 'node:async_hooks'
import type { UnidadeDeTrabalho } from '#shared/use-cases/unidade-de-trabalho'
import { publicarAposCommit } from '#shared/use-cases/coletor-de-eventos'
import type {
  ArmazemDeDocumentos,
  ChaveDeDocumento,
  Documento,
  OperacaoDeEscrita,
} from '#shared/use-cases/armazem-de-documentos'

const id = (chave: ChaveDeDocumento) => `${chave.pk}|${chave.sk}`
const chaveDe = (operacao: OperacaoDeEscrita): ChaveDeDocumento =>
  operacao.tipo === 'gravar' ? operacao.documento : operacao.chave

/** Escritas pendentes da Unidade de Trabalho ativa, uma por documento. */
const pendentes = new AsyncLocalStorage<Map<string, OperacaoDeEscrita>>()

/**
 * Armazém que participa da Unidade de Trabalho: dentro dela, as escritas são
 * acumuladas e enviadas juntas, em uma única transação, ao final; fora dela,
 * seguem direto para o armazém real.
 *
 * Duas escritas no mesmo documento são fundidas (o banco não aceita o mesmo
 * item duas vezes numa transação): vale o conteúdo mais recente com a condição
 * da primeira, que é a que reflete o estado lido. Leituras por chave enxergam
 * as escritas pendentes; consultas (partição e índice) leem só o que já foi
 * confirmado.
 */
export class ArmazemTransacional implements ArmazemDeDocumentos {
  constructor(private readonly real: ArmazemDeDocumentos) {}

  async obter(chave: ChaveDeDocumento): Promise<Documento | null> {
    const pendente = pendentes.getStore()?.get(id(chave))
    if (pendente) {
      return pendente.tipo === 'gravar' ? structuredClone(pendente.documento) : null
    }
    return this.real.obter(chave)
  }

  async obterVarios(chaves: ChaveDeDocumento[]): Promise<Documento[]> {
    const buffer = pendentes.getStore()
    if (!buffer || buffer.size === 0) return this.real.obterVarios(chaves)
    const encontrados: Documento[] = []
    for (const chave of chaves) {
      const documento = await this.obter(chave)
      if (documento) encontrados.push(documento)
    }
    return encontrados
  }

  consultarParticao(pk: string, prefixoSk?: string): Promise<Documento[]> {
    return this.real.consultarParticao(pk, prefixoSk)
  }

  consultarIndice(gsi1pk: string, limite?: number): Promise<Documento[]> {
    return this.real.consultarIndice(gsi1pk, limite)
  }

  async transacionar(operacoes: OperacaoDeEscrita[]): Promise<void> {
    const buffer = pendentes.getStore()
    if (!buffer) return this.real.transacionar(operacoes)

    for (const operacao of operacoes) {
      const chave = id(chaveDe(operacao))
      const anterior = buffer.get(chave)
      if (anterior?.tipo === 'gravar' && operacao.tipo === 'gravar') {
        buffer.set(chave, { ...operacao, condicao: anterior.condicao })
      } else {
        buffer.set(chave, operacao)
      }
    }
  }

  /** Envia ao armazém real as escritas acumuladas em `buffer`. */
  async confirmar(buffer: Map<string, OperacaoDeEscrita>): Promise<void> {
    if (buffer.size > 0) await this.real.transacionar([...buffer.values()])
  }
}

/**
 * Unidade de Trabalho sobre o armazém de documentos: tudo que os repositórios
 * gravarem dentro de `executar` é confirmado de uma vez, ou nada é. Os Eventos
 * de Domínio coletados só são publicados depois da confirmação.
 */
export class UnidadeDeTrabalhoDeDocumentos implements UnidadeDeTrabalho {
  constructor(private readonly armazem: ArmazemTransacional) {}

  async executar<T>(operacao: () => Promise<T>): Promise<T> {
    // Unidade aninhada participa da externa.
    if (pendentes.getStore()) return operacao()

    return publicarAposCommit(async () => {
      const buffer = new Map<string, OperacaoDeEscrita>()
      const resultado = await pendentes.run(buffer, operacao)
      await this.armazem.confirmar(buffer)
      return resultado
    })
  }
}
