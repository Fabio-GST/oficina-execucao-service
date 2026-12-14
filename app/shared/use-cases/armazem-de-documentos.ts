import { ErroDeDominio } from '#shared/entities/erros'

/** Chave primária de um documento: partição (`pk`) e ordenação (`sk`). */
export interface ChaveDeDocumento {
  pk: string
  sk: string
}

/**
 * Documento persistido. `versao` sustenta o controle otimista de concorrência;
 * `gsi1pk`/`gsi1sk` posicionam o documento no índice secundário de listagens.
 */
export type Documento = ChaveDeDocumento & {
  versao?: number
  gsi1pk?: string
  gsi1sk?: string
  [atributo: string]: unknown
}

/** Condição de uma gravação: o documento não pode existir, ou deve estar na versão lida. */
export type CondicaoDeGravacao = { naoExiste: true } | { versao: number }

export type OperacaoDeEscrita =
  | { tipo: 'gravar'; documento: Documento; condicao?: CondicaoDeGravacao }
  | { tipo: 'remover'; chave: ChaveDeDocumento }

/**
 * Uma condição de gravação não foi atendida: outro processo alterou o mesmo
 * documento entre a leitura e a escrita. A operação inteira foi desfeita.
 */
export class ConflitoDeConcorrencia extends ErroDeDominio {
  readonly codigo = 'CONFLITO_DE_RECURSO'

  constructor() {
    super('O registro foi alterado por outra operação. Tente novamente.')
  }
}

/**
 * Porta de persistência orientada a documentos (banco NoSQL chave-valor).
 *
 * Os repositórios dependem apenas deste contrato; a implementação de produção
 * usa o DynamoDB e a de testes mantém os documentos em memória.
 */
export interface ArmazemDeDocumentos {
  obter(chave: ChaveDeDocumento): Promise<Documento | null>
  obterVarios(chaves: ChaveDeDocumento[]): Promise<Documento[]>
  /** Documentos de uma partição, em ordem crescente de `sk`. */
  consultarParticao(pk: string, prefixoSk?: string): Promise<Documento[]>
  /** Documentos do índice secundário, em ordem crescente de `gsi1sk`. */
  consultarIndice(gsi1pk: string, limite?: number): Promise<Documento[]>
  /** Aplica todas as operações de forma atômica, ou nenhuma. */
  transacionar(operacoes: OperacaoDeEscrita[]): Promise<void>
}
