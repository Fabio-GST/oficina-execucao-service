import type { ApplicationService } from '@adonisjs/core/types'
import type { ArmazemDeDocumentos } from '#shared/use-cases/armazem-de-documentos'
import { ArmazemEmMemoria } from '#shared/frameworks-drivers/armazem/armazem-em-memoria'
import {
  ArmazemTransacional,
  UnidadeDeTrabalhoDeDocumentos,
} from '#shared/frameworks-drivers/armazem/unidade-de-trabalho-de-documentos'
import {
  CaixaDeSaidaDocumentos,
  RegistroDeMensagensProcessadasDocumentos,
} from '#shared/interface-adapters/caixa-de-saida-documentos'
import { ProcessadorDeMensagens } from '#shared/use-cases/processador-de-mensagens'
import { PublicarPendentes } from '#shared/use-cases/publicar-pendentes'
import { ConsumirMensagens } from '#shared/use-cases/consumir-mensagens'
import { MonitorarFilas, type FilaMonitorada } from '#shared/use-cases/monitorar-filas'
import type { PublicadorDeMensagens } from '#shared/use-cases/caixa-de-saida'
import { PublicadorEmMemoria } from '#shared/frameworks-drivers/mensageria/publicador-em-memoria'
import { Trabalhador } from '#shared/frameworks-drivers/mensageria/trabalhador'
import { registrarServicos } from '#modulos/servicos/frameworks-drivers/fabrica'
import { registrarEstoque } from '#modulos/estoque/frameworks-drivers/fabrica'
import { registrarDiagnostico } from '#modulos/diagnostico/frameworks-drivers/fabrica'
import { registrarExecucao } from '#modulos/execucao/frameworks-drivers/fabrica'
import {
  AbrirDiagnostico,
  CancelarDiagnostico,
} from '#modulos/diagnostico/use-cases/comandos-da-saga'
import {
  AoReceberCancelarDiagnostico,
  AoReceberIniciarDiagnostico,
} from '#modulos/diagnostico/interface-adapters/mensagens/manipuladores'
import {
  LiberarReservas,
  ReservarPecasEEnfileirar,
} from '#modulos/execucao/use-cases/comandos-da-saga'
import {
  AoReceberLiberarReservas,
  AoReceberReservarPecasEEnfileirar,
} from '#modulos/execucao/interface-adapters/mensagens/manipuladores'

/** Variável de ambiente obrigatória para o driver escolhido. */
function exigir(nome: string, valor: string | undefined): string {
  if (!valor)
    throw new Error(`Variável de ambiente ${nome} é obrigatória para o driver configurado.`)
  return valor
}

/**
 * Provider raiz: pluga no ciclo de vida do AdonisJS a persistência, a
 * mensageria e as composition roots de cada bounded context
 * (`registrar<Modulo>` em `frameworks-drivers/fabrica.ts`).
 *
 * Drivers (variáveis `ARMAZEM_DRIVER` e `MENSAGERIA_DRIVER`):
 * - `memoria`: tudo no processo, sem AWS — testes e desenvolvimento local;
 * - `dynamodb` / `aws`: tabela DynamoDB, tópico SNS e fila SQS do ambiente.
 */
export default class ProvedorDeModulos {
  private trabalhadores: Trabalhador[] = []

  constructor(protected app: ApplicationService) {}

  register() {
    const c = this.app.container

    // --- Persistência -------------------------------------------------------
    c.singleton(ArmazemEmMemoria, () => new ArmazemEmMemoria())
    c.singleton(ArmazemTransacional, async (r) => {
      const { default: env } = await import('#start/env')
      let real: ArmazemDeDocumentos
      if (env.get('ARMAZEM_DRIVER', 'memoria') === 'dynamodb') {
        const { ArmazemDynamoDb } =
          await import('#shared/frameworks-drivers/armazem/armazem-dynamodb')
        real = new ArmazemDynamoDb(exigir('DYNAMODB_TABELA', env.get('DYNAMODB_TABELA')))
      } else {
        real = await r.make(ArmazemEmMemoria)
      }
      return new ArmazemTransacional(real)
    })
    c.singleton(
      UnidadeDeTrabalhoDeDocumentos,
      async (r) => new UnidadeDeTrabalhoDeDocumentos(await r.make(ArmazemTransacional))
    )

    // --- Mensageria: caixa de saída e consumidor idempotente ----------------
    c.singleton(CaixaDeSaidaDocumentos, async (r) => {
      const { rastreamento } = await import('#shared/frameworks-drivers/mensageria/fabrica')
      return new CaixaDeSaidaDocumentos(await r.make(ArmazemTransacional), rastreamento)
    })
    c.singleton(
      RegistroDeMensagensProcessadasDocumentos,
      async (r) => new RegistroDeMensagensProcessadasDocumentos(await r.make(ArmazemTransacional))
    )
    c.singleton(PublicadorEmMemoria, () => new PublicadorEmMemoria())
    c.singleton(PublicarPendentes, async (r) => {
      const { default: env } = await import('#start/env')
      let publicador: PublicadorDeMensagens
      if (env.get('MENSAGERIA_DRIVER', 'memoria') === 'aws') {
        const { PublicadorSns } =
          await import('#shared/frameworks-drivers/mensageria/publicador-sns')
        publicador = new PublicadorSns(exigir('SNS_TOPICO_ARN', env.get('SNS_TOPICO_ARN')))
      } else {
        publicador = await r.make(PublicadorEmMemoria)
      }
      return new PublicarPendentes(await r.make(CaixaDeSaidaDocumentos), publicador)
    })
    c.singleton(ProcessadorDeMensagens, async (r) => {
      const processador = new ProcessadorDeMensagens(
        await r.make(RegistroDeMensagensProcessadasDocumentos),
        await r.make(UnidadeDeTrabalhoDeDocumentos)
      )
      // Comandos da Saga atendidos por este serviço (ADR 0008).
      processador.registrar(new AoReceberIniciarDiagnostico(await r.make(AbrirDiagnostico)))
      processador.registrar(new AoReceberCancelarDiagnostico(await r.make(CancelarDiagnostico)))
      processador.registrar(
        new AoReceberReservarPecasEEnfileirar(await r.make(ReservarPecasEEnfileirar))
      )
      processador.registrar(new AoReceberLiberarReservas(await r.make(LiberarReservas)))
      return processador
    })

    // --- Bounded contexts ---------------------------------------------------
    registrarServicos(this.app)
    registrarEstoque(this.app)
    registrarDiagnostico(this.app)
    registrarExecucao(this.app)
  }

  /**
   * Com a mensageria real e o servidor HTTP no ar, inicia os dois laços de
   * segundo plano: o que publica a caixa de saída no SNS e o que consome a
   * fila SQS do serviço.
   */
  async ready() {
    if (this.app.getEnvironment() !== 'web') return
    const { default: env } = await import('#start/env')
    if (env.get('MENSAGERIA_DRIVER', 'memoria') !== 'aws') return

    const { default: logger } = await import('@adonisjs/core/services/logger')
    const { FilaSqs } = await import('#shared/frameworks-drivers/mensageria/fila-sqs')
    const { rastreamento } = await import('#shared/frameworks-drivers/mensageria/fabrica')
    const c = this.app.container

    const publicarPendentes = await c.make(PublicarPendentes)
    const consumirMensagens = new ConsumirMensagens(
      new FilaSqs(exigir('SQS_FILA_URL', env.get('SQS_FILA_URL'))),
      await c.make(ProcessadorDeMensagens),
      rastreamento,
      { falha: (mensagem, detalhes) => logger.error(detalhes, mensagem) }
    )

    const aoFalhar = (nome: string, erro: unknown) =>
      logger.error({ err: erro, trabalhador: nome }, 'falha em rodada de mensageria')
    this.trabalhadores = [
      new Trabalhador('publicador', () => publicarPendentes.executar(), {
        intervaloMs: 500,
        esperaAposErroMs: 5000,
        aoFalhar,
      }),
      // A própria fila faz a espera (long polling), então não há intervalo.
      new Trabalhador('consumidor', () => consumirMensagens.executar(), {
        intervaloMs: 0,
        esperaAposErroMs: 5000,
        aoFalhar,
      }),
    ]

    // Profundidade da fila e da DLQ para o painel e o alerta de mensagens na
    // DLQ (etapa 8). Sem a URL da DLQ, mede só a fila principal.
    const { MedidorSqs } = await import('#shared/frameworks-drivers/mensageria/medidor-sqs')
    const { telemetria } = await import('#shared/frameworks-drivers/telemetria/fabrica')
    const filas: FilaMonitorada[] = [
      { papel: 'principal', medidor: new MedidorSqs(env.get('SQS_FILA_URL')!) },
    ]
    const dlq = env.get('SQS_DLQ_URL')
    if (dlq) filas.push({ papel: 'dlq', medidor: new MedidorSqs(dlq) })
    const monitorarFilas = new MonitorarFilas('execucao', filas, telemetria)
    this.trabalhadores.push(
      new Trabalhador('filas', () => monitorarFilas.executar(), {
        intervaloMs: 60_000,
        esperaAposErroMs: 60_000,
        aoFalhar,
      })
    )

    for (const trabalhador of this.trabalhadores) trabalhador.iniciar()
    logger.info(
      'mensageria iniciada: publicador da caixa de saída, consumidor da fila e medição das filas'
    )
  }

  /** Espera as rodadas em curso terminarem antes de o processo encerrar. */
  async shutdown() {
    await Promise.all(this.trabalhadores.map((trabalhador) => trabalhador.parar()))
  }
}
