import type { ServicoDeNotificacao } from '#shared/use-cases/servico-de-notificacao'
import { ServicoDeNotificacaoLog } from './servico-de-notificacao-log.js'

/**
 * Notificações deste serviço (alerta ao almoxarife) são registradas em log,
 * que o New Relic coleta e transforma em alerta. O envio de e-mail ao cliente
 * pertence ao OS Service.
 */
export const servicoDeNotificacao: ServicoDeNotificacao = new ServicoDeNotificacaoLog()
