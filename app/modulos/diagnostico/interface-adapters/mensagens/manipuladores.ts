import type { ManipuladorDeMensagem } from '#shared/use-cases/processador-de-mensagens'
import { contextoDe, type Mensagem } from '#shared/use-cases/mensagem'
import type { VeiculoEmDiagnostico } from '../../entities/diagnostico.js'
import type { AbrirDiagnostico, CancelarDiagnostico } from '../../use-cases/comandos-da-saga.js'

interface DadosIniciarDiagnostico {
  revisao: number
  prioridade: string
  veiculo: VeiculoEmDiagnostico
  descricaoDoProblema: string
}

/** Comando `IniciarDiagnostico` → abre o diagnóstico da OS. */
export class AoReceberIniciarDiagnostico implements ManipuladorDeMensagem {
  readonly tipo = 'IniciarDiagnostico'

  constructor(private readonly abrirDiagnostico: AbrirDiagnostico) {}

  async manipular(mensagem: Mensagem): Promise<void> {
    const dados = mensagem.dados as unknown as DadosIniciarDiagnostico
    await this.abrirDiagnostico.executar({
      contexto: contextoDe(mensagem),
      revisao: dados.revisao,
      prioridade: dados.prioridade,
      veiculo: dados.veiculo,
      descricaoDoProblema: dados.descricaoDoProblema,
    })
  }
}

/** Comando `CancelarDiagnostico` → compensação. */
export class AoReceberCancelarDiagnostico implements ManipuladorDeMensagem {
  readonly tipo = 'CancelarDiagnostico'

  constructor(private readonly cancelarDiagnostico: CancelarDiagnostico) {}

  async manipular(mensagem: Mensagem): Promise<void> {
    await this.cancelarDiagnostico.executar({ contexto: contextoDe(mensagem) })
  }
}
