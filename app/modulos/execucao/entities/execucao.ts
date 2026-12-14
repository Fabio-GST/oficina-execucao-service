import { RaizAgregado } from '#shared/entities/raiz-agregado'
import { RegraDeNegocioViolada } from '#shared/entities/erros'

export enum StatusExecucao {
  NA_FILA = 'NA_FILA',
  EM_EXECUCAO = 'EM_EXECUCAO',
  FINALIZADA = 'FINALIZADA',
  CANCELADA = 'CANCELADA',
}

/** Serviço a executar ou peça a aplicar. O preço não interessa à execução. */
export interface ItemDeExecucao {
  tipo: 'SERVICO' | 'PECA'
  referenciaId: string
  descricao: string
  quantidade: number
}

/** Quantidade de uma peça comprometida com a execução. */
export interface PecaDaExecucao {
  pecaId: string
  descricao: string
  quantidade: number
}

interface PropsExecucao {
  id?: string
  ordemServicoId: string
  sagaId: string
  prioridade: string
  itens: ItemDeExecucao[]
  status: StatusExecucao
  enfileiradaEm: Date
  iniciadaEm?: Date | null
  finalizadaEm?: Date | null
}

/**
 * Execução de uma Ordem de Serviço aprovada e paga: entra na fila da oficina
 * com as peças já reservadas, é iniciada pelo mecânico e finalizada com a
 * baixa das peças no estoque.
 */
export class Execucao extends RaizAgregado {
  private readonly props: Required<PropsExecucao>

  private constructor(props: PropsExecucao) {
    super(props.id)
    this.props = {
      ...props,
      id: this.id,
      itens: props.itens.map((item) => ({ ...item })),
      iniciadaEm: props.iniciadaEm ?? null,
      finalizadaEm: props.finalizadaEm ?? null,
    }
  }

  static enfileirar(dados: {
    ordemServicoId: string
    sagaId: string
    prioridade: string
    itens: ItemDeExecucao[]
  }): Execucao {
    if (dados.itens.length === 0) {
      throw new RegraDeNegocioViolada('Execução sem itens não pode entrar na fila.')
    }
    return new Execucao({ ...dados, status: StatusExecucao.NA_FILA, enfileiradaEm: new Date() })
  }

  static reconstituir(props: PropsExecucao & { id: string }): Execucao {
    return new Execucao(props)
  }

  /**
   * Volta para a fila uma execução cancelada por compensação (a OS foi
   * renegociada e aprovada de novo), com os itens do novo orçamento.
   */
  reenfileirar(dados: { prioridade: string; itens: ItemDeExecucao[] }): void {
    if (this.props.status !== StatusExecucao.CANCELADA) {
      throw new RegraDeNegocioViolada(
        `Execução não pode voltar à fila no status ${this.props.status}.`
      )
    }
    if (dados.itens.length === 0) {
      throw new RegraDeNegocioViolada('Execução sem itens não pode entrar na fila.')
    }
    this.props.prioridade = dados.prioridade
    this.props.itens = dados.itens.map((item) => ({ ...item }))
    this.props.status = StatusExecucao.NA_FILA
    this.props.enfileiradaEm = new Date()
    this.props.iniciadaEm = null
    this.props.finalizadaEm = null
  }

  iniciar(): void {
    if (this.props.status !== StatusExecucao.NA_FILA) {
      throw new RegraDeNegocioViolada(
        `Execução não pode ser iniciada no status ${this.props.status}.`
      )
    }
    this.props.status = StatusExecucao.EM_EXECUCAO
    this.props.iniciadaEm = new Date()
  }

  finalizar(): void {
    if (this.props.status !== StatusExecucao.EM_EXECUCAO) {
      throw new RegraDeNegocioViolada(
        `Execução não pode ser finalizada no status ${this.props.status}.`
      )
    }
    this.props.status = StatusExecucao.FINALIZADA
    this.props.finalizadaEm = new Date()
  }

  /** Compensação da Saga: retira da fila. Só faz sentido enquanto está ativa. */
  cancelar(): void {
    if (!this.ativa) {
      throw new RegraDeNegocioViolada(
        `Execução não pode ser cancelada no status ${this.props.status}.`
      )
    }
    this.props.status = StatusExecucao.CANCELADA
  }

  /** Na fila ou em andamento: ainda mantém peças reservadas. */
  get ativa(): boolean {
    return [StatusExecucao.NA_FILA, StatusExecucao.EM_EXECUCAO].includes(this.props.status)
  }

  /** Peças comprometidas, com as quantidades somadas por peça. */
  get pecas(): PecaDaExecucao[] {
    return somarPecas(this.props.itens)
  }

  /** Posição relativa na fila: prioridade ALTA antes, depois ordem de chegada. */
  get ordemNaFila(): string {
    return `${this.props.prioridade === 'ALTA' ? '0' : '1'}#${this.props.enfileiradaEm.toISOString()}#${this.id}`
  }

  get ordemServicoId(): string {
    return this.props.ordemServicoId
  }
  get sagaId(): string {
    return this.props.sagaId
  }
  get prioridade(): string {
    return this.props.prioridade
  }
  get itens(): ItemDeExecucao[] {
    return this.props.itens.map((item) => ({ ...item }))
  }
  get status(): StatusExecucao {
    return this.props.status
  }
  get enfileiradaEm(): Date {
    return this.props.enfileiradaEm
  }
  get iniciadaEm(): Date | null {
    return this.props.iniciadaEm
  }
  get finalizadaEm(): Date | null {
    return this.props.finalizadaEm
  }
}

/** Agrupa os itens do tipo PECA, somando as quantidades da mesma peça. */
export function somarPecas(itens: ItemDeExecucao[]): PecaDaExecucao[] {
  const porPeca = new Map<string, PecaDaExecucao>()
  for (const item of itens) {
    if (item.tipo !== 'PECA') continue
    const atual = porPeca.get(item.referenciaId)
    if (atual) {
      atual.quantidade += item.quantidade
    } else {
      porPeca.set(item.referenciaId, {
        pecaId: item.referenciaId,
        descricao: item.descricao,
        quantidade: item.quantidade,
      })
    }
  }
  return [...porPeca.values()]
}
