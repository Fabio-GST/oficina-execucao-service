import { RaizAgregado } from '#shared/entities/raiz-agregado'
import { ErroDeValidacao, RegraDeNegocioViolada } from '#shared/entities/erros'
import { Dinheiro } from '#shared/entities/objetos-de-valor/dinheiro'

export enum StatusDiagnostico {
  ABERTO = 'ABERTO',
  EM_ANDAMENTO = 'EM_ANDAMENTO',
  CONCLUIDO = 'CONCLUIDO',
  FALHOU = 'FALHOU',
  CANCELADO = 'CANCELADO',
}

export type TipoDeItem = 'SERVICO' | 'PECA'

/** Serviço a executar ou peça a aplicar, com o preço vigente no diagnóstico. */
export interface ItemDeDiagnostico {
  tipo: TipoDeItem
  referenciaId: string
  descricao: string
  precoUnitario: Dinheiro
  quantidade: number
}

export interface VeiculoEmDiagnostico {
  placa: string
  marca: string
  modelo: string
  ano: number
}

interface PropsDiagnostico {
  id?: string
  ordemServicoId: string
  sagaId: string
  revisao: number
  prioridade: string
  veiculo: VeiculoEmDiagnostico
  descricaoDoProblema: string
  status: StatusDiagnostico
  itens: ItemDeDiagnostico[]
  observacoes?: string | null
  motivoDaFalha?: string | null
  abertoEm: Date
  encerradoEm?: Date | null
}

const ENCERRADOS = [
  StatusDiagnostico.CONCLUIDO,
  StatusDiagnostico.FALHOU,
  StatusDiagnostico.CANCELADO,
]

/**
 * Diagnóstico de uma Ordem de Serviço: o mecânico avalia o veículo e relaciona
 * os serviços e as peças necessários, que dão origem ao orçamento. Cada
 * renegociação abre uma nova `revisao` para a mesma OS.
 */
export class Diagnostico extends RaizAgregado {
  private readonly props: Required<PropsDiagnostico>

  private constructor(props: PropsDiagnostico) {
    super(props.id)
    this.props = {
      ...props,
      id: this.id,
      itens: props.itens.map((item) => ({ ...item })),
      observacoes: props.observacoes ?? null,
      motivoDaFalha: props.motivoDaFalha ?? null,
      encerradoEm: props.encerradoEm ?? null,
    }
  }

  static abrir(dados: {
    ordemServicoId: string
    sagaId: string
    revisao: number
    prioridade: string
    veiculo: VeiculoEmDiagnostico
    descricaoDoProblema: string
  }): Diagnostico {
    if (!Number.isInteger(dados.revisao) || dados.revisao < 1) {
      throw new ErroDeValidacao('Revisão do diagnóstico deve ser um inteiro positivo.')
    }
    return new Diagnostico({
      ...dados,
      status: StatusDiagnostico.ABERTO,
      itens: [],
      abertoEm: new Date(),
    })
  }

  static reconstituir(props: PropsDiagnostico & { id: string }): Diagnostico {
    return new Diagnostico(props)
  }

  /** O mecânico assume o diagnóstico. */
  assumir(): void {
    if (this.props.status !== StatusDiagnostico.ABERTO) {
      throw new RegraDeNegocioViolada(
        `Diagnóstico não pode ser assumido no status ${this.props.status}.`
      )
    }
    this.props.status = StatusDiagnostico.EM_ANDAMENTO
  }

  /** Inclui um item; o mesmo serviço ou peça tem a quantidade somada. */
  adicionarItem(item: ItemDeDiagnostico): void {
    this.exigirEmAndamento()
    if (!Number.isInteger(item.quantidade) || item.quantidade <= 0) {
      throw new ErroDeValidacao('Quantidade do item deve ser um inteiro positivo.')
    }
    const existente = this.props.itens.find(
      (i) => i.tipo === item.tipo && i.referenciaId === item.referenciaId
    )
    if (existente) {
      existente.quantidade += item.quantidade
      existente.precoUnitario = item.precoUnitario
      existente.descricao = item.descricao
    } else {
      this.props.itens.push({ ...item })
    }
  }

  removerItem(tipo: TipoDeItem, referenciaId: string): void {
    this.exigirEmAndamento()
    const indice = this.props.itens.findIndex(
      (i) => i.tipo === tipo && i.referenciaId === referenciaId
    )
    if (indice === -1) {
      throw new RegraDeNegocioViolada('Item não consta no diagnóstico.')
    }
    this.props.itens.splice(indice, 1)
  }

  /** Fecha o diagnóstico; a partir daqui os itens seguem para o orçamento. */
  concluir(observacoes?: string | null): void {
    this.exigirEmAndamento()
    if (this.props.itens.length === 0) {
      throw new RegraDeNegocioViolada('Diagnóstico sem itens não pode ser concluído.')
    }
    this.props.observacoes = observacoes?.trim() || null
    this.encerrar(StatusDiagnostico.CONCLUIDO)
  }

  /** Registra que não foi possível diagnosticar ou atender o veículo. */
  falhar(motivo: string): void {
    if (this.encerrado) {
      throw new RegraDeNegocioViolada(`Diagnóstico já encerrado (${this.props.status}).`)
    }
    if (!motivo?.trim()) {
      throw new ErroDeValidacao('Motivo da falha é obrigatório.')
    }
    this.props.motivoDaFalha = motivo.trim()
    this.encerrar(StatusDiagnostico.FALHOU)
  }

  /**
   * Compensação da Saga: descarta o diagnóstico. É idempotente — cancelar um
   * diagnóstico já cancelado não é erro.
   */
  cancelar(): void {
    if (this.props.status === StatusDiagnostico.CANCELADO) return
    this.encerrar(StatusDiagnostico.CANCELADO)
  }

  private encerrar(status: StatusDiagnostico): void {
    this.props.status = status
    this.props.encerradoEm = new Date()
  }

  private exigirEmAndamento(): void {
    if (this.props.status !== StatusDiagnostico.EM_ANDAMENTO) {
      throw new RegraDeNegocioViolada(
        `Operação permitida apenas com o diagnóstico em andamento (status atual: ${this.props.status}).`
      )
    }
  }

  get encerrado(): boolean {
    return ENCERRADOS.includes(this.props.status)
  }

  get total(): Dinheiro {
    return this.props.itens.reduce(
      (soma, item) => soma.somar(item.precoUnitario.multiplicar(item.quantidade)),
      Dinheiro.zero()
    )
  }

  get ordemServicoId(): string {
    return this.props.ordemServicoId
  }
  get sagaId(): string {
    return this.props.sagaId
  }
  get revisao(): number {
    return this.props.revisao
  }
  get prioridade(): string {
    return this.props.prioridade
  }
  get veiculo(): VeiculoEmDiagnostico {
    return { ...this.props.veiculo }
  }
  get descricaoDoProblema(): string {
    return this.props.descricaoDoProblema
  }
  get status(): StatusDiagnostico {
    return this.props.status
  }
  get itens(): ItemDeDiagnostico[] {
    return this.props.itens.map((item) => ({ ...item }))
  }
  get observacoes(): string | null {
    return this.props.observacoes
  }
  get motivoDaFalha(): string | null {
    return this.props.motivoDaFalha
  }
  get abertoEm(): Date {
    return this.props.abertoEm
  }
  get encerradoEm(): Date | null {
    return this.props.encerradoEm
  }
}
