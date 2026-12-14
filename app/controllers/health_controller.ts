import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { ArmazemTransacional } from '#shared/frameworks-drivers/armazem/unidade-de-trabalho-de-documentos'

/**
 * Healthcheck do serviço, usado pelas probes do Kubernetes e pelo HEALTHCHECK
 * da imagem Docker.
 */
@inject()
export default class HealthController {
  constructor(private armazem: ArmazemTransacional) {}

  /**
   * @liveness
   * @summary Liveness: o processo está respondendo
   * @responseBody 200 - {"status":"ok"} - Processo saudável
   */
  async liveness() {
    return { status: 'ok' }
  }

  /**
   * @readiness
   * @summary Readiness: o serviço consegue ler a sua base de dados
   * @responseBody 200 - {"status":"ok","banco":"ok"} - Pronto para receber tráfego
   * @responseBody 503 - {"status":"indisponivel","banco":"falha"} - Base inacessível
   */
  async readiness({ response, logger }: HttpContext) {
    try {
      await this.armazem.obter({ pk: 'SAUDE', sk: 'SAUDE' })
      return { status: 'ok', banco: 'ok' }
    } catch (erro) {
      logger.error({ err: erro }, 'readiness: falha ao consultar a base de dados')
      return response.serviceUnavailable({ status: 'indisponivel', banco: 'falha' })
    }
  }
}
