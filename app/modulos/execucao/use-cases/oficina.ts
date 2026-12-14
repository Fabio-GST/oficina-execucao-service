import type { CasoDeUso } from '#shared/use-cases/caso-de-uso'
import type { CaixaDeSaida } from '#shared/use-cases/caixa-de-saida'
import type { UnidadeDeTrabalho } from '#shared/use-cases/unidade-de-trabalho'
import { criarMensagem, type ContextoDaSaga } from '#shared/use-cases/mensagem'
import { RecursoNaoEncontrado } from '#shared/entities/erros'
import type { Execucao } from '../entities/execucao.js'
import type { RepositorioDeExecucoes } from './ports/repositorio-de-execucoes.js'
import type { PortalDeEstoque } from './ports/portal-de-estoque.js'
import { paraDTO, type ExecucaoDTO } from './dtos.js'

async function execucaoDaOrdem(
  repositorio: RepositorioDeExecucoes,
  ordemServicoId: string
): Promise<Execucao> {
  const execucao = await repositorio.buscarPorOrdem(ordemServicoId)
  if (!execucao) {
    throw new RecursoNaoEncontrado('Execução da Ordem de Serviço', ordemServicoId)
  }
  return execucao
}

const contextoDe = (execucao: Execucao): ContextoDaSaga => ({
  sagaId: execucao.sagaId,
  ordemServicoId: execucao.ordemServicoId,
})

/** O mecânico inicia o reparo; a Saga é avisada com `ExecucaoIniciada`. */
export class IniciarExecucao implements CasoDeUso<string, ExecucaoDTO> {
  constructor(
    private readonly repositorio: RepositorioDeExecucoes,
    private readonly caixaDeSaida: CaixaDeSaida,
    private readonly unidadeDeTrabalho: UnidadeDeTrabalho
  ) {}

  executar(ordemServicoId: string): Promise<ExecucaoDTO> {
    return this.unidadeDeTrabalho.executar(async () => {
      const execucao = await execucaoDaOrdem(this.repositorio, ordemServicoId)
      execucao.iniciar()
      await this.repositorio.salvar(execucao)
      await this.caixaDeSaida.registrar(criarMensagem('ExecucaoIniciada', contextoDe(execucao), {}))
      return paraDTO(execucao)
    })
  }
}

/**
 * Conclui o reparo: dá baixa definitiva nas peças reservadas e comunica o
 * OS Service com `ExecucaoFinalizada`.
 */
export class FinalizarExecucao implements CasoDeUso<string, ExecucaoDTO> {
  constructor(
    private readonly repositorio: RepositorioDeExecucoes,
    private readonly estoque: PortalDeEstoque,
    private readonly caixaDeSaida: CaixaDeSaida,
    private readonly unidadeDeTrabalho: UnidadeDeTrabalho
  ) {}

  executar(ordemServicoId: string): Promise<ExecucaoDTO> {
    return this.unidadeDeTrabalho.executar(async () => {
      const execucao = await execucaoDaOrdem(this.repositorio, ordemServicoId)
      execucao.finalizar()
      await this.estoque.utilizar(execucao.pecas)
      await this.repositorio.salvar(execucao)
      await this.caixaDeSaida.registrar(
        criarMensagem('ExecucaoFinalizada', contextoDe(execucao), {
          finalizadaEm: execucao.finalizadaEm!.toISOString(),
        })
      )
      return paraDTO(execucao)
    })
  }
}

/** Fila de execução, na ordem de atendimento. */
export class ListarFila implements CasoDeUso<void, ExecucaoDTO[]> {
  constructor(private readonly repositorio: RepositorioDeExecucoes) {}

  async executar(): Promise<ExecucaoDTO[]> {
    const fila = await this.repositorio.listarFila()
    return fila.map(paraDTO)
  }
}

export class ObterExecucao implements CasoDeUso<string, ExecucaoDTO> {
  constructor(private readonly repositorio: RepositorioDeExecucoes) {}

  async executar(ordemServicoId: string): Promise<ExecucaoDTO> {
    return paraDTO(await execucaoDaOrdem(this.repositorio, ordemServicoId))
  }
}
