/*
|--------------------------------------------------------------------------
| Registro de Manipuladores de Eventos de Domínio (Políticas)
|--------------------------------------------------------------------------
|
| Políticas internas a este serviço: reagem a um Evento de Domínio de um
| contexto e disparam um comando em outro, dentro do mesmo processo. Os
| agregados registram eventos durante os casos de uso; a publicação acontece
| após o commit (ver `coletor-de-eventos.ts`).
|
| A comunicação com os outros microsserviços NÃO passa por aqui: ela usa a
| caixa de saída e as mensagens do contrato (SNS/SQS).
|
| Mapa evento → política:
|   estoque.abaixo-do-minimo → alertar almoxarife + solicitar compra
|
*/

import app from '@adonisjs/core/services/app'
import { barramentoDeEventos } from '#shared/frameworks-drivers/eventos/barramento-de-eventos'
import { servicoDeNotificacao } from '#shared/frameworks-drivers/notificacao/fabrica'
import { SolicitarCompra } from '#modulos/estoque/use-cases/solicitar-compra'
import { SolicitarCompraAoAtingirMinimo } from '#politicas/solicitar-compra-ao-atingir-minimo'

barramentoDeEventos.registrar(
  new SolicitarCompraAoAtingirMinimo(async (entrada) => {
    const solicitarCompra = await app.container.make(SolicitarCompra)
    return solicitarCompra.executar(entrada)
  }, servicoDeNotificacao)
)
