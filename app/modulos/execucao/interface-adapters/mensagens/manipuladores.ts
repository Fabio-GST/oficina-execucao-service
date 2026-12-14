import type { ManipuladorDeMensagem } from '#shared/use-cases/processador-de-mensagens'
import { contextoDe, type ItemDeContrato, type Mensagem } from '#shared/use-cases/mensagem'
import type { LiberarReservas, ReservarPecasEEnfileirar } from '../../use-cases/comandos-da-saga.js'

/** Comando `ReservarPecasEEnfileirar` → reserva as peças e põe a OS na fila. */
export class AoReceberReservarPecasEEnfileirar implements ManipuladorDeMensagem {
  readonly tipo = 'ReservarPecasEEnfileirar'

  constructor(private readonly reservarEEnfileirar: ReservarPecasEEnfileirar) {}

  async manipular(mensagem: Mensagem): Promise<void> {
    const dados = mensagem.dados as unknown as { prioridade: string; itens: ItemDeContrato[] }
    await this.reservarEEnfileirar.executar({
      contexto: contextoDe(mensagem),
      prioridade: dados.prioridade,
      itens: dados.itens.map((item) => ({
        tipo: item.tipo,
        referenciaId: item.referenciaId,
        descricao: item.descricao,
        quantidade: item.quantidade,
      })),
    })
  }
}

/** Comando `LiberarReservas` → compensação. */
export class AoReceberLiberarReservas implements ManipuladorDeMensagem {
  readonly tipo = 'LiberarReservas'

  constructor(private readonly liberarReservas: LiberarReservas) {}

  async manipular(mensagem: Mensagem): Promise<void> {
    await this.liberarReservas.executar({ contexto: contextoDe(mensagem) })
  }
}
