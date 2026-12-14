import type { CaixaDeSaida, FilaDeSaida, MensagemPendente } from '#shared/use-cases/caixa-de-saida'
import type { Mensagem } from '#shared/use-cases/mensagem'
import type { RegistroDeMensagensProcessadas } from '#shared/use-cases/processador-de-mensagens'
import type { ArmazemDeDocumentos, Documento } from '#shared/use-cases/armazem-de-documentos'
import type {
  CabecalhosDeRastreamento,
  PropagadorDeRastreamento,
} from '#shared/use-cases/rastreamento'

/** Retenção das mensagens publicadas e dos ids processados (igual à do SQS). */
const RETENCAO_EM_SEGUNDOS = 14 * 24 * 60 * 60
const expiraEm = () => Math.floor(Date.now() / 1000) + RETENCAO_EM_SEGUNDOS

const INDICE_PENDENTES = 'SAIDA#PENDENTE'

/**
 * Posição da mensagem na fila de saída: instante do registro mais um contador
 * do processo. O contador desempata mensagens registradas no mesmo
 * milissegundo, que é o caso comum de dois eventos da mesma transação.
 */
let sequencia = 0
function proximaPosicao(): string {
  sequencia = (sequencia + 1) % 1_000_000_000
  return `${new Date().toISOString()}#${String(sequencia).padStart(9, '0')}`
}
const chaveDeSaida = (id: string) => ({ pk: `SAIDA#${id}`, sk: 'MENSAGEM' })
const chaveDeProcessada = (id: string) => ({ pk: `PROCESSADA#${id}`, sk: 'MENSAGEM' })

/**
 * Caixa de saída sobre o armazém de documentos. Como usa o armazém
 * transacional, `registrar` entra na mesma transação do agregado quando
 * chamado dentro de uma Unidade de Trabalho.
 *
 * Pendentes ficam no índice `SAIDA#PENDENTE`, na ordem em que foram
 * registradas; ao confirmar, a mensagem sai do índice e ganha prazo de expiração
 * (atributo `expiraEm`, TTL da tabela).
 */
export class CaixaDeSaidaDocumentos implements CaixaDeSaida, FilaDeSaida {
  constructor(
    private readonly armazem: ArmazemDeDocumentos,
    private readonly rastreamento: PropagadorDeRastreamento
  ) {}

  async registrar(mensagem: Mensagem<object>): Promise<void> {
    await this.armazem.transacionar([
      {
        tipo: 'gravar',
        documento: {
          ...chaveDeSaida(mensagem.id),
          gsi1pk: INDICE_PENDENTES,
          gsi1sk: proximaPosicao(),
          mensagem,
          rastreamento: this.rastreamento.capturar(),
        },
        condicao: { naoExiste: true },
      },
    ])
  }

  async pendentes(limite: number): Promise<MensagemPendente[]> {
    const documentos = await this.armazem.consultarIndice(INDICE_PENDENTES, limite)
    return documentos.map((documento) => ({
      mensagem: documento.mensagem as Mensagem,
      rastreamento: (documento.rastreamento ?? {}) as CabecalhosDeRastreamento,
      confirmar: () => this.confirmar(documento),
    }))
  }

  private async confirmar(documento: Documento): Promise<void> {
    // Sem as chaves do índice, a mensagem deixa de constar entre as pendentes.
    const publicado: Documento = { ...documento }
    delete publicado.gsi1pk
    delete publicado.gsi1sk
    await this.armazem.transacionar([
      {
        tipo: 'gravar',
        documento: { ...publicado, publicadaEm: new Date().toISOString(), expiraEm: expiraEm() },
      },
    ])
  }
}

/** Ids das mensagens já consumidas, para a idempotência do consumidor. */
export class RegistroDeMensagensProcessadasDocumentos implements RegistroDeMensagensProcessadas {
  constructor(private readonly armazem: ArmazemDeDocumentos) {}

  async jaProcessada(id: string): Promise<boolean> {
    return (await this.armazem.obter(chaveDeProcessada(id))) !== null
  }

  async marcar(id: string): Promise<void> {
    await this.armazem.transacionar([
      {
        tipo: 'gravar',
        documento: {
          ...chaveDeProcessada(id),
          processadaEm: new Date().toISOString(),
          expiraEm: expiraEm(),
        },
        condicao: { naoExiste: true },
      },
    ])
  }
}
