import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import {
  apresentarDiagnostico,
  apresentarDiagnosticos,
} from '../presenters/apresentador-de-diagnostico.js'
import {
  AdicionarItemAoDiagnostico,
  AssumirDiagnostico,
  ConcluirDiagnostico,
  RegistrarFalhaNoDiagnostico,
  RemoverItemDoDiagnostico,
} from '../../use-cases/atendimento.js'
import { ListarDiagnosticos, ObterDiagnostico } from '../../use-cases/consultas.js'
import type { StatusDiagnostico } from '../../entities/diagnostico.js'
import {
  adicionarItemValidator,
  concluirDiagnosticoValidator,
  listarDiagnosticosValidator,
  registrarFalhaValidator,
  removerItemValidator,
} from '../../frameworks-drivers/validadores/diagnostico_validadores.js'

@inject()
export default class DiagnosticosController {
  constructor(
    private listarDiagnosticos: ListarDiagnosticos,
    private obterDiagnostico: ObterDiagnostico,
    private assumirDiagnostico: AssumirDiagnostico,
    private adicionarItemUseCase: AdicionarItemAoDiagnostico,
    private removerItemUseCase: RemoverItemDoDiagnostico,
    private concluirDiagnostico: ConcluirDiagnostico,
    private registrarFalha: RegistrarFalhaNoDiagnostico
  ) {}

  /**
   * @index
   * @tag Diagnóstico
   * @summary Lista os diagnósticos pendentes (abertos e em andamento) ou de um status
   * @paramQuery status - ABERTO, EM_ANDAMENTO, CONCLUIDO, FALHOU ou CANCELADO - @type(string)
   * @responseBody 200 - [{"id":"uuid","ordemServicoId":"uuid","revisao":1,"status":"ABERTO"}] - Lista de diagnósticos
   */
  async index({ request }: HttpContext) {
    const { status } = await listarDiagnosticosValidator.validate(request.qs())
    return apresentarDiagnosticos(
      await this.listarDiagnosticos.executar(status as StatusDiagnostico | undefined)
    )
  }

  /**
   * @show
   * @tag Diagnóstico
   * @summary Diagnóstico vigente de uma Ordem de Serviço
   * @paramPath id - Identificador (UUID) da Ordem de Serviço - @type(string)
   * @responseBody 200 - {"id":"uuid","ordemServicoId":"uuid","revisao":1,"status":"EM_ANDAMENTO","itens":[],"total":0} - Diagnóstico encontrado
   * @responseBody 404 - {"erro":{"codigo":"RECURSO_NAO_ENCONTRADO","mensagem":"Diagnóstico da Ordem de Serviço não encontrado(a)"}} - OS sem diagnóstico
   */
  async show({ params }: HttpContext) {
    return apresentarDiagnostico(await this.obterDiagnostico.executar(params.id))
  }

  /**
   * @assumir
   * @tag Diagnóstico
   * @summary O mecânico assume o diagnóstico (publica DiagnosticoIniciado)
   * @paramPath id - Identificador (UUID) da Ordem de Serviço - @type(string)
   * @responseBody 200 - {"id":"uuid","ordemServicoId":"uuid","status":"EM_ANDAMENTO"} - Diagnóstico em andamento
   * @responseBody 422 - {"erro":{"codigo":"REGRA_DE_NEGOCIO_VIOLADA","mensagem":"Diagnóstico não pode ser assumido no status CONCLUIDO."}} - Transição inválida
   */
  async assumir({ params }: HttpContext) {
    return apresentarDiagnostico(await this.assumirDiagnostico.executar(params.id))
  }

  /**
   * @adicionarItem
   * @tag Diagnóstico
   * @summary Inclui um serviço ou peça do catálogo, com o preço vigente
   * @paramPath id - Identificador (UUID) da Ordem de Serviço - @type(string)
   * @requestBody {"tipo":"PECA","referenciaId":"uuid","quantidade":2}
   * @responseBody 200 - {"id":"uuid","itens":[{"tipo":"PECA","referenciaId":"uuid","descricao":"Pastilha","precoUnitario":129.9,"quantidade":2}],"total":259.8} - Item incluído
   * @responseBody 404 - {"erro":{"codigo":"RECURSO_NAO_ENCONTRADO","mensagem":"Peça não encontrado(a): uuid"}} - Item fora do catálogo
   */
  async adicionarItem({ params, request }: HttpContext) {
    const dados = await request.validateUsing(adicionarItemValidator)
    return apresentarDiagnostico(
      await this.adicionarItemUseCase.executar({ ordemServicoId: params.id, ...dados })
    )
  }

  /**
   * @removerItem
   * @tag Diagnóstico
   * @summary Remove um item do diagnóstico
   * @paramPath id - Identificador (UUID) da Ordem de Serviço - @type(string)
   * @paramPath tipo - SERVICO ou PECA - @type(string)
   * @paramPath referenciaId - Identificador (UUID) do serviço ou da peça - @type(string)
   * @responseBody 200 - {"id":"uuid","itens":[],"total":0} - Item removido
   */
  async removerItem({ params }: HttpContext) {
    const dados = await removerItemValidator.validate({
      tipo: params.tipo,
      referenciaId: params.referenciaId,
    })
    return apresentarDiagnostico(
      await this.removerItemUseCase.executar({ ordemServicoId: params.id, ...dados })
    )
  }

  /**
   * @concluir
   * @tag Diagnóstico
   * @summary Fecha o diagnóstico e envia os itens para o orçamento (publica DiagnosticoConcluido)
   * @paramPath id - Identificador (UUID) da Ordem de Serviço - @type(string)
   * @requestBody {"observacoes":"Pastilhas dianteiras no limite"}
   * @responseBody 200 - {"id":"uuid","status":"CONCLUIDO","total":439.8} - Diagnóstico concluído
   * @responseBody 422 - {"erro":{"codigo":"REGRA_DE_NEGOCIO_VIOLADA","mensagem":"Diagnóstico sem itens não pode ser concluído."}} - Sem itens
   */
  async concluir({ params, request }: HttpContext) {
    const dados = await request.validateUsing(concluirDiagnosticoValidator)
    return apresentarDiagnostico(
      await this.concluirDiagnostico.executar({ ordemServicoId: params.id, ...dados })
    )
  }

  /**
   * @falhar
   * @tag Diagnóstico
   * @summary Registra que o veículo não pôde ser diagnosticado (publica DiagnosticoFalhou)
   * @paramPath id - Identificador (UUID) da Ordem de Serviço - @type(string)
   * @requestBody {"motivo":"Veículo sem condições de teste"}
   * @responseBody 200 - {"id":"uuid","status":"FALHOU","motivoDaFalha":"Veículo sem condições de teste"} - Falha registrada
   */
  async falhar({ params, request }: HttpContext) {
    const dados = await request.validateUsing(registrarFalhaValidator)
    return apresentarDiagnostico(
      await this.registrarFalha.executar({ ordemServicoId: params.id, ...dados })
    )
  }
}
