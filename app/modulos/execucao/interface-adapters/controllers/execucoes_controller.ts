import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { apresentarExecucao, apresentarFila } from '../presenters/apresentador-de-execucao.js'
import {
  FinalizarExecucao,
  IniciarExecucao,
  ListarFila,
  ObterExecucao,
} from '../../use-cases/oficina.js'

@inject()
export default class ExecucoesController {
  constructor(
    private listarFila: ListarFila,
    private obterExecucao: ObterExecucao,
    private iniciarExecucao: IniciarExecucao,
    private finalizarExecucao: FinalizarExecucao
  ) {}

  /**
   * @index
   * @tag Fila de Execução
   * @summary Fila de execução na ordem de atendimento (prioridade ALTA primeiro, depois chegada)
   * @responseBody 200 - [{"posicao":1,"id":"uuid","ordemServicoId":"uuid","prioridade":"ALTA","status":"NA_FILA","itens":[{"tipo":"PECA","referenciaId":"uuid","descricao":"Pastilha","quantidade":2}],"enfileiradaEm":"2026-12-14T12:00:00.000Z"}] - Execuções ativas
   */
  async index() {
    return apresentarFila(await this.listarFila.executar())
  }

  /**
   * @show
   * @tag Fila de Execução
   * @summary Execução de uma Ordem de Serviço
   * @paramPath id - Identificador (UUID) da Ordem de Serviço - @type(string)
   * @responseBody 200 - {"id":"uuid","ordemServicoId":"uuid","status":"EM_EXECUCAO"} - Execução encontrada
   * @responseBody 404 - {"erro":{"codigo":"RECURSO_NAO_ENCONTRADO","mensagem":"Execução da Ordem de Serviço não encontrado(a)"}} - OS fora da fila
   */
  async show({ params }: HttpContext) {
    return apresentarExecucao(await this.obterExecucao.executar(params.id))
  }

  /**
   * @iniciar
   * @tag Fila de Execução
   * @summary O mecânico inicia o reparo (publica ExecucaoIniciada)
   * @paramPath id - Identificador (UUID) da Ordem de Serviço - @type(string)
   * @responseBody 200 - {"id":"uuid","status":"EM_EXECUCAO","iniciadaEm":"2026-12-14T13:00:00.000Z"} - Reparo iniciado
   * @responseBody 422 - {"erro":{"codigo":"REGRA_DE_NEGOCIO_VIOLADA","mensagem":"Execução não pode ser iniciada no status FINALIZADA."}} - Transição inválida
   */
  async iniciar({ params }: HttpContext) {
    return apresentarExecucao(await this.iniciarExecucao.executar(params.id))
  }

  /**
   * @finalizar
   * @tag Fila de Execução
   * @summary Conclui o reparo, baixa as peças e comunica o OS Service (publica ExecucaoFinalizada)
   * @paramPath id - Identificador (UUID) da Ordem de Serviço - @type(string)
   * @responseBody 200 - {"id":"uuid","status":"FINALIZADA","finalizadaEm":"2026-12-14T15:30:00.000Z"} - Reparo concluído
   */
  async finalizar({ params }: HttpContext) {
    return apresentarExecucao(await this.finalizarExecucao.executar(params.id))
  }
}
