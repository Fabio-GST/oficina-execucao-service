import type { CasoDeUso } from '#shared/use-cases/caso-de-uso'
import type { CaixaDeSaida } from '#shared/use-cases/caixa-de-saida'
import type { UnidadeDeTrabalho } from '#shared/use-cases/unidade-de-trabalho'
import { criarMensagem, type ContextoDaSaga } from '#shared/use-cases/mensagem'
import { Diagnostico, type VeiculoEmDiagnostico } from '../entities/diagnostico.js'
import type { RepositorioDeDiagnosticos } from './ports/repositorio-de-diagnosticos.js'
import { paraDTO, type DiagnosticoDTO } from './dtos.js'

export interface EntradaAbrirDiagnostico {
  contexto: ContextoDaSaga
  revisao: number
  prioridade: string
  veiculo: VeiculoEmDiagnostico
  descricaoDoProblema: string
}

/**
 * Comando `IniciarDiagnostico` da Saga: coloca a OS na lista de diagnósticos a
 * fazer. Idempotente por (OS, revisão): o mesmo comando reenviado devolve o
 * diagnóstico já aberto.
 */
export class AbrirDiagnostico implements CasoDeUso<EntradaAbrirDiagnostico, DiagnosticoDTO> {
  constructor(private readonly repositorio: RepositorioDeDiagnosticos) {}

  async executar(entrada: EntradaAbrirDiagnostico): Promise<DiagnosticoDTO> {
    const { ordemServicoId, sagaId } = entrada.contexto
    const existente = await this.repositorio.buscar(ordemServicoId, entrada.revisao)
    if (existente) return paraDTO(existente)

    const diagnostico = Diagnostico.abrir({
      ordemServicoId,
      sagaId,
      revisao: entrada.revisao,
      prioridade: entrada.prioridade,
      veiculo: entrada.veiculo,
      descricaoDoProblema: entrada.descricaoDoProblema,
    })
    await this.repositorio.salvar(diagnostico)
    return paraDTO(diagnostico)
  }
}

/**
 * Comando `CancelarDiagnostico` da Saga (compensação): descarta o diagnóstico
 * mais recente da OS e confirma com `DiagnosticoCancelado`. Responde mesmo que
 * não haja o que cancelar, para o orquestrador poder seguir.
 */
export class CancelarDiagnostico implements CasoDeUso<{ contexto: ContextoDaSaga }, void> {
  constructor(
    private readonly repositorio: RepositorioDeDiagnosticos,
    private readonly caixaDeSaida: CaixaDeSaida,
    private readonly unidadeDeTrabalho: UnidadeDeTrabalho
  ) {}

  async executar({ contexto }: { contexto: ContextoDaSaga }): Promise<void> {
    await this.unidadeDeTrabalho.executar(async () => {
      const diagnostico = await this.repositorio.buscarMaisRecente(contexto.ordemServicoId)
      if (diagnostico) {
        diagnostico.cancelar()
        await this.repositorio.salvar(diagnostico)
      }
      await this.caixaDeSaida.registrar(criarMensagem('DiagnosticoCancelado', contexto, {}))
    })
  }
}
