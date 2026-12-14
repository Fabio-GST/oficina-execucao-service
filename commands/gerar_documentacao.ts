import { writeFile } from 'node:fs/promises'
import { BaseCommand } from '@adonisjs/core/ace'
import type { CommandOptions } from '@adonisjs/core/types/ace'

/**
 * Grava a especificação OpenAPI em `swagger.json`, na raiz do projeto. Roda
 * antes do build da imagem (ver Dockerfile): as anotações dos controllers só
 * existem nos fontes TypeScript, então em produção a API serve este arquivo.
 */
export default class GerarDocumentacao extends BaseCommand {
  static commandName = 'docs:generate'
  static description = 'Gera o swagger.json servido em produção'
  static options: CommandOptions = { startApp: true }

  async run() {
    if (this.app.inProduction) {
      this.logger.error(
        'docs:generate lê os fontes TypeScript: rode fora de produção, antes do build.'
      )
      this.exitCode = 1
      return
    }
    // Fora do servidor HTTP as rotas ainda não foram consolidadas.
    const router = await this.app.container.make('router')
    router.commit()

    const { ARQUIVO_DA_ESPECIFICACAO, gerarEspecificacao } = await import('#start/documentacao')
    const especificacao = await gerarEspecificacao()
    const destino = this.app.makePath(ARQUIVO_DA_ESPECIFICACAO)
    await writeFile(destino, JSON.stringify(especificacao, null, 2))
    this.logger.success(
      `${ARQUIVO_DA_ESPECIFICACAO} gerado com ${Object.keys(especificacao.paths ?? {}).length} caminhos`
    )
  }
}
