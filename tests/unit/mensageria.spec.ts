import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import { ArmazemEmMemoria } from '#shared/frameworks-drivers/armazem/armazem-em-memoria'
import {
  ArmazemTransacional,
  UnidadeDeTrabalhoDeDocumentos,
} from '#shared/frameworks-drivers/armazem/unidade-de-trabalho-de-documentos'
import {
  CaixaDeSaidaDocumentos,
  RegistroDeMensagensProcessadasDocumentos,
} from '#shared/interface-adapters/caixa-de-saida-documentos'
import { ConflitoDeConcorrencia } from '#shared/use-cases/armazem-de-documentos'
import { contextoDe, criarMensagem, type Mensagem } from '#shared/use-cases/mensagem'
import {
  ProcessadorDeMensagens,
  type RegistroDeMensagensProcessadas,
} from '#shared/use-cases/processador-de-mensagens'
import { PublicarPendentes } from '#shared/use-cases/publicar-pendentes'
import {
  ConsumirMensagens,
  interpretar,
  type MensagemRecebida,
} from '#shared/use-cases/consumir-mensagens'
import { RastreamentoNulo } from '#shared/use-cases/rastreamento'
import { PublicadorEmMemoria } from '#shared/frameworks-drivers/mensageria/publicador-em-memoria'
import { PublicadorSns } from '#shared/frameworks-drivers/mensageria/publicador-sns'
import { FilaSqs } from '#shared/frameworks-drivers/mensageria/fila-sqs'
import { Trabalhador } from '#shared/frameworks-drivers/mensageria/trabalhador'
import { capturarErro } from '#tests/helpers/erros'

const contexto = () => ({ sagaId: randomUUID(), ordemServicoId: randomUUID() })
const mensagem = (tipo = 'IniciarDiagnostico', dados: object = {}) =>
  criarMensagem(tipo, contexto(), dados) as Mensagem

function montar() {
  const real = new ArmazemEmMemoria()
  const armazem = new ArmazemTransacional(real)
  const unidade = new UnidadeDeTrabalhoDeDocumentos(armazem)
  const rastreamento = {
    capturar: () => ({ traceparent: '00-abc-def-01' }),
    continuar: <T>(_c: unknown, _n: string, operacao: () => Promise<T>) => operacao(),
  }
  const caixa = new CaixaDeSaidaDocumentos(armazem, rastreamento)
  const registro = new RegistroDeMensagensProcessadasDocumentos(armazem)
  return { real, armazem, unidade, caixa, registro }
}

test.group('Envelope de mensagem', () => {
  test('criarMensagem preenche o envelope do contrato', ({ assert }) => {
    const ctx = { ...contexto(), causadaPor: randomUUID() }
    const m = criarMensagem('ExecucaoIniciada', ctx, {})
    assert.match(m.id, /^[0-9a-f-]{36}$/)
    assert.deepInclude(m, { tipo: 'ExecucaoIniciada', versao: 1, origem: 'execucao', ...ctx })
    assert.isFalse(Number.isNaN(Date.parse(m.ocorridoEm)))
  })

  test('sem causa, o campo causadaPor não é enviado', ({ assert }) => {
    assert.notProperty(criarMensagem('ExecucaoIniciada', contexto(), {}), 'causadaPor')
  })

  test('contextoDe encadeia a resposta à mensagem recebida', ({ assert }) => {
    const recebida = mensagem()
    assert.deepEqual(contextoDe(recebida), {
      sagaId: recebida.sagaId,
      ordemServicoId: recebida.ordemServicoId,
      causadaPor: recebida.id,
    })
  })
})

test.group('Caixa de saída (outbox)', () => {
  test('mensagem registrada fica pendente com o contexto de rastreamento', async ({ assert }) => {
    const { caixa } = montar()
    const m = mensagem()
    await caixa.registrar(m)
    const [pendente] = await caixa.pendentes(10)
    assert.deepEqual(pendente.mensagem, m)
    assert.deepEqual(pendente.rastreamento, { traceparent: '00-abc-def-01' })
  })

  test('registrar dentro da unidade de trabalho só vale se ela confirmar', async ({ assert }) => {
    const { caixa, unidade } = montar()
    await capturarErro(() =>
      unidade.executar(async () => {
        await caixa.registrar(mensagem())
        throw new Error('desfaz')
      })
    )
    assert.lengthOf(await caixa.pendentes(10), 0)

    await unidade.executar(() => caixa.registrar(mensagem()))
    assert.lengthOf(await caixa.pendentes(10), 1)
  })

  test('publica na ordem de registro, confirma e marca prazo de expiração', async ({ assert }) => {
    const { caixa, real } = montar()
    const mensagens = ['A', 'B', 'C'].map((tipo) => mensagem(tipo))
    // Registradas no mesmo milissegundo: a ordem de registro tem de se manter.
    for (const m of mensagens) await caixa.registrar(m)

    const publicador = new PublicadorEmMemoria()
    const publicadas = await new PublicarPendentes(caixa, publicador).executar()

    assert.equal(publicadas, 3)
    assert.deepEqual(
      publicador.publicadas.map((m) => m.tipo),
      ['A', 'B', 'C']
    )
    assert.lengthOf(await caixa.pendentes(10), 0)
    const guardada = await real.obter({ pk: `SAIDA#${mensagens[0].id}`, sk: 'MENSAGEM' })
    assert.isString(guardada!.publicadaEm)
    assert.isAbove(guardada!.expiraEm as number, Date.now() / 1000)
    assert.notProperty(guardada, 'gsi1pk')

    publicador.limpar()
    assert.lengthOf(publicador.publicadas, 0)
  })

  test('respeita o limite por rodada', async ({ assert }) => {
    const { caixa } = montar()
    for (let i = 0; i < 3; i++) await caixa.registrar(mensagem())
    const publicar = new PublicarPendentes(caixa, new PublicadorEmMemoria())
    assert.equal(await publicar.executar(2), 2)
    assert.equal(await publicar.executar(2), 1)
    assert.equal(await publicar.executar(2), 0)
  })

  test('falha do broker interrompe a rodada e mantém as pendentes para nova tentativa', async ({
    assert,
  }) => {
    const { caixa } = montar()
    for (let i = 0; i < 3; i++) {
      await caixa.registrar(mensagem())
    }
    let chamadas = 0
    const instavel = {
      publicar: async () => {
        if (++chamadas === 2) throw new Error('SNS indisponível')
      },
    }
    const erro = await capturarErro(() => new PublicarPendentes(caixa, instavel).executar())
    assert.equal((erro as Error).message, 'SNS indisponível')
    assert.lengthOf(await caixa.pendentes(10), 2)
  })
})

test.group('Consumidor idempotente', () => {
  function comManipulador(efeito: (m: Mensagem) => Promise<void>) {
    const base = montar()
    const processador = new ProcessadorDeMensagens(base.registro, base.unidade)
    processador.registrar({ tipo: 'IniciarDiagnostico', manipular: efeito })
    return { ...base, processador }
  }

  test('processa uma vez; a reentrega é descartada como duplicada', async ({ assert }) => {
    let efeitos = 0
    const { processador } = comManipulador(async () => {
      efeitos++
    })
    const m = mensagem()
    assert.equal(await processador.processar(m), 'processada')
    assert.equal(await processador.processar(m), 'duplicada')
    assert.equal(efeitos, 1)
    assert.deepEqual(processador.tiposAceitos, ['IniciarDiagnostico'])
  })

  test('tipo sem manipulador é ignorado', async ({ assert }) => {
    const { processador } = comManipulador(async () => {})
    assert.equal(await processador.processar(mensagem('OrcamentoAprovado')), 'ignorada')
  })

  test('falha do manipulador desfaz o efeito e não marca a mensagem', async ({ assert }) => {
    let tentativas = 0
    const base = montar()
    const processador = new ProcessadorDeMensagens(base.registro, base.unidade)
    processador.registrar({
      tipo: 'IniciarDiagnostico',
      manipular: async () => {
        await base.armazem.transacionar([{ tipo: 'gravar', documento: { pk: 'EFEITO', sk: '1' } }])
        if (++tentativas === 1) throw new Error('falha transitória')
      },
    })
    const m = mensagem()

    const erro = await capturarErro(() => processador.processar(m))
    assert.equal((erro as Error).message, 'falha transitória')
    assert.isNull(await base.real.obter({ pk: 'EFEITO', sk: '1' }))
    assert.isFalse(await base.registro.jaProcessada(m.id))

    // A fila reentrega e a segunda tentativa conclui.
    assert.equal(await processador.processar(m), 'processada')
    assert.isNotNull(await base.real.obter({ pk: 'EFEITO', sk: '1' }))
  })

  test('duas entregas simultâneas: a que perde a corrida é tratada como duplicada', async ({
    assert,
  }) => {
    const base = montar()
    const processador = new ProcessadorDeMensagens(base.registro, base.unidade)
    const m = mensagem()
    processador.registrar({
      tipo: 'IniciarDiagnostico',
      // Enquanto esta entrega trabalha, a outra conclui e marca o id.
      manipular: () => new RegistroDeMensagensProcessadasDocumentos(base.real).marcar(m.id),
    })
    assert.equal(await processador.processar(m), 'duplicada')
  })

  test('conflito de concorrência que não é duplicidade é propagado', async ({ assert }) => {
    const registro: RegistroDeMensagensProcessadas = {
      jaProcessada: async () => false,
      marcar: async () => {},
    }
    const processador = new ProcessadorDeMensagens(registro, montar().unidade)
    processador.registrar({
      tipo: 'IniciarDiagnostico',
      manipular: async () => {
        throw new ConflitoDeConcorrencia()
      },
    })
    const erro = await capturarErro(() => processador.processar(mensagem()))
    assert.instanceOf(erro, ConflitoDeConcorrencia)
  })
})

test.group('Consumo da fila', () => {
  const recebida = (corpo: unknown, atributos: Record<string, string> = {}) => {
    const estado = { confirmada: false }
    const item: MensagemRecebida = {
      corpo: typeof corpo === 'string' ? corpo : JSON.stringify(corpo),
      atributos,
      confirmar: async () => {
        estado.confirmada = true
      },
    }
    return { item, estado }
  }

  test('interpreta o envelope puro com os cabeçalhos de rastreamento', ({ assert }) => {
    const m = mensagem()
    const { item } = recebida(m, { traceparent: 'tp', newrelic: 'nr', tipo: m.tipo })
    assert.deepEqual(interpretar(item), {
      mensagem: m,
      rastreamento: { traceparent: 'tp', newrelic: 'nr' },
    })
  })

  test('interpreta a notificação do SNS (envelope em Message)', ({ assert }) => {
    const m = mensagem()
    const { item } = recebida({
      Type: 'Notification',
      Message: JSON.stringify(m),
      MessageAttributes: {
        traceparent: { Type: 'String', Value: 'tp-sns' },
        semValor: { Type: 'Binary' },
      },
    })
    assert.deepEqual(interpretar(item), { mensagem: m, rastreamento: { traceparent: 'tp-sns' } })

    const semAtributos = recebida({ Type: 'Notification', Message: JSON.stringify(m) })
    assert.deepEqual(interpretar(semAtributos.item).rastreamento, {})
  })

  test('recusa corpo fora do contrato', ({ assert }) => {
    assert.throws(() => interpretar(recebida({ id: 'x' }).item), /faltam tipo, versao/)
    assert.throws(() => interpretar(recebida('não é json').item))
  })

  test('confirma as processadas e deixa na fila as que falharam', async ({ assert }) => {
    const base = montar()
    const processador = new ProcessadorDeMensagens(base.registro, base.unidade)
    processador.registrar({
      tipo: 'IniciarDiagnostico',
      manipular: async (m) => {
        if ((m.dados as { falhar?: boolean }).falhar) throw new Error('não deu')
      },
    })
    const boa = recebida(mensagem())
    const comFalha = recebida(mensagem('IniciarDiagnostico', { falhar: true }))
    const invalida = recebida('{')
    const versaoNova = recebida({ ...mensagem(), versao: 2 })
    const deOutroServico = recebida(mensagem('OrcamentoAprovado'))

    const falhas: string[] = []
    const continuacoes: string[] = []
    const consumir = new ConsumirMensagens(
      {
        receber: async () => [
          boa.item,
          comFalha.item,
          invalida.item,
          versaoNova.item,
          deOutroServico.item,
        ],
      },
      processador,
      {
        capturar: () => ({}),
        continuar: (_c, nome, operacao) => {
          continuacoes.push(nome)
          return operacao()
        },
      },
      { falha: (_m, detalhes) => falhas.push(String((detalhes.err as Error).message)) }
    )

    assert.deepEqual(await consumir.executar(), { recebidas: 5, confirmadas: 2 })
    assert.isTrue(boa.estado.confirmada)
    assert.isTrue(deOutroServico.estado.confirmada)
    assert.isFalse(comFalha.estado.confirmada)
    assert.isFalse(invalida.estado.confirmada)
    assert.isFalse(versaoNova.estado.confirmada)
    assert.lengthOf(falhas, 3)
    assert.include(falhas[0], 'não deu')
    assert.include(falhas[2], 'Versão 2')
    assert.include(continuacoes, 'Mensagem/IniciarDiagnostico')
  })

  test('RastreamentoNulo não propaga nada e executa a operação', async ({ assert }) => {
    const nulo = new RastreamentoNulo()
    assert.deepEqual(nulo.capturar(), {})
    assert.equal(await nulo.continuar({}, 'x', async () => 7), 7)
  })
})

test.group('Adaptadores SNS e SQS', () => {
  test('publica no tópico com tipo, versão, saga e rastreamento como atributos', async ({
    assert,
  }) => {
    const enviados: any[] = []
    const publicador = new PublicadorSns('arn:aws:sns:us-east-1:000000000000:oficina-eventos-hml', {
      send: (async (comando: any) => enviados.push(comando.input)) as any,
    })
    const m = mensagem('ExecucaoEnfileirada', { posicaoNaFila: 1 })
    await publicador.publicar(m, { traceparent: '00-abc-def-01' })

    const [entrada] = enviados
    assert.equal(entrada.TopicArn, 'arn:aws:sns:us-east-1:000000000000:oficina-eventos-hml')
    assert.deepEqual(JSON.parse(entrada.Message), m)
    assert.deepEqual(entrada.MessageAttributes, {
      tipo: { DataType: 'String', StringValue: 'ExecucaoEnfileirada' },
      versao: { DataType: 'Number', StringValue: '1' },
      sagaId: { DataType: 'String', StringValue: m.sagaId },
      traceparent: { DataType: 'String', StringValue: '00-abc-def-01' },
    })
    assert.doesNotThrow(() => new PublicadorSns('arn'))
  })

  test('recebe por long polling e só apaga a mensagem ao confirmar', async ({ assert }) => {
    const enviados: any[] = []
    const fila = new FilaSqs('https://sqs/fila', {
      send: (async (comando: any) => {
        enviados.push({ nome: comando.constructor.name, ...comando.input })
        if (comando.constructor.name !== 'ReceiveMessageCommand') return {}
        return {
          Messages: [
            {
              Body: '{"a":1}',
              ReceiptHandle: 'recibo-1',
              MessageAttributes: {
                tipo: { DataType: 'String', StringValue: 'X' },
                binario: { DataType: 'Binary' },
              },
            },
            { ReceiptHandle: 'recibo-2' },
          ],
        }
      }) as any,
    })

    const [primeira, semCorpo] = await fila.receber()
    assert.deepInclude(enviados[0], {
      QueueUrl: 'https://sqs/fila',
      WaitTimeSeconds: 20,
      MaxNumberOfMessages: 10,
    })
    assert.equal(primeira.corpo, '{"a":1}')
    assert.deepEqual(primeira.atributos, { tipo: 'X' })
    assert.equal(semCorpo.corpo, '')
    assert.lengthOf(enviados, 1)

    await primeira.confirmar()
    assert.deepInclude(enviados[1], { nome: 'DeleteMessageCommand', ReceiptHandle: 'recibo-1' })
    assert.doesNotThrow(() => new FilaSqs('url'))
  })

  test('fila vazia devolve lista vazia', async ({ assert }) => {
    const fila = new FilaSqs('url', { send: (async () => ({})) as any }, 0)
    assert.deepEqual(await fila.receber(), [])
  })
})

test.group('Trabalhador de segundo plano', () => {
  const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))

  test('repete as rodadas até ser parado e aguarda a rodada em curso', async ({ assert }) => {
    let rodadas = 0
    let emCurso = false
    const trabalhador = new Trabalhador(
      't',
      async () => {
        emCurso = true
        rodadas++
        await esperar(5)
        emCurso = false
      },
      { intervaloMs: 1, esperaAposErroMs: 1, aoFalhar: () => {} }
    )
    trabalhador.iniciar()
    trabalhador.iniciar() // segunda chamada não cria outro laço
    await esperar(40)
    await trabalhador.parar()
    assert.isFalse(emCurso)
    assert.isAbove(rodadas, 1)
    const aoParar = rodadas
    await esperar(20)
    assert.equal(rodadas, aoParar)
  })

  test('erro em uma rodada é registrado e o laço continua', async ({ assert }) => {
    const falhas: string[] = []
    let rodadas = 0
    const trabalhador = new Trabalhador(
      'publicador',
      async () => {
        if (++rodadas === 1) throw new Error('fora do ar')
      },
      {
        intervaloMs: 0,
        esperaAposErroMs: 1,
        aoFalhar: (nome, erro) => falhas.push(`${nome}: ${(erro as Error).message}`),
      }
    )
    trabalhador.iniciar()
    await esperar(30)
    await trabalhador.parar()
    assert.deepEqual(falhas, ['publicador: fora do ar'])
    assert.isAbove(rodadas, 1)
  })

  test('parar interrompe a espera entre rodadas sem aguardar o intervalo', async ({ assert }) => {
    const trabalhador = new Trabalhador('t', async () => {}, {
      intervaloMs: 60_000,
      esperaAposErroMs: 60_000,
      aoFalhar: () => {},
    })
    trabalhador.iniciar()
    await esperar(10)
    const inicio = Date.now()
    await trabalhador.parar()
    assert.isBelow(Date.now() - inicio, 1000)
    await trabalhador.parar() // parar de novo é inofensivo
  })
})
