import type { CasoDeUso } from '#shared/use-cases/caso-de-uso'
import type { CaixaDeSaida } from '#shared/use-cases/caixa-de-saida'
import type { UnidadeDeTrabalho } from '#shared/use-cases/unidade-de-trabalho'
import { criarMensagem, type ContextoDaSaga } from '#shared/use-cases/mensagem'
import { RecursoNaoEncontrado, RegraDeNegocioViolada } from '#shared/entities/erros'
import { Dinheiro } from '#shared/entities/objetos-de-valor/dinheiro'
import type { Diagnostico, TipoDeItem } from '../entities/diagnostico.js'
import type { RepositorioDeDiagnosticos } from './ports/repositorio-de-diagnosticos.js'
import type { PortalDeCatalogo } from './ports/portal-de-catalogo.js'
import { paraDTO, paraItemDeContrato, type DiagnosticoDTO } from './dtos.js'

/** Carrega o diagnóstico vigente (revisão mais recente) da OS ou falha com 404. */
async function diagnosticoDaOrdem(
  repositorio: RepositorioDeDiagnosticos,
  ordemServicoId: string
): Promise<Diagnostico> {
  const diagnostico = await repositorio.buscarMaisRecente(ordemServicoId)
  if (!diagnostico) {
    throw new RecursoNaoEncontrado('Diagnóstico da Ordem de Serviço', ordemServicoId)
  }
  return diagnostico
}

const contextoDe = (diagnostico: Diagnostico): ContextoDaSaga => ({
  sagaId: diagnostico.sagaId,
  ordemServicoId: diagnostico.ordemServicoId,
})

/** O mecânico assume o diagnóstico; a Saga é avisada com `DiagnosticoIniciado`. */
export class AssumirDiagnostico implements CasoDeUso<string, DiagnosticoDTO> {
  constructor(
    private readonly repositorio: RepositorioDeDiagnosticos,
    private readonly caixaDeSaida: CaixaDeSaida,
    private readonly unidadeDeTrabalho: UnidadeDeTrabalho
  ) {}

  executar(ordemServicoId: string): Promise<DiagnosticoDTO> {
    return this.unidadeDeTrabalho.executar(async () => {
      const diagnostico = await diagnosticoDaOrdem(this.repositorio, ordemServicoId)
      diagnostico.assumir()
      await this.repositorio.salvar(diagnostico)
      await this.caixaDeSaida.registrar(
        criarMensagem('DiagnosticoIniciado', contextoDe(diagnostico), {
          revisao: diagnostico.revisao,
        })
      )
      return paraDTO(diagnostico)
    })
  }
}

export interface EntradaItemDoDiagnostico {
  ordemServicoId: string
  tipo: TipoDeItem
  referenciaId: string
  quantidade: number
}

/** Inclui um serviço ou peça do catálogo, com o preço vigente. */
export class AdicionarItemAoDiagnostico implements CasoDeUso<
  EntradaItemDoDiagnostico,
  DiagnosticoDTO
> {
  constructor(
    private readonly repositorio: RepositorioDeDiagnosticos,
    private readonly catalogo: PortalDeCatalogo
  ) {}

  async executar(entrada: EntradaItemDoDiagnostico): Promise<DiagnosticoDTO> {
    const diagnostico = await diagnosticoDaOrdem(this.repositorio, entrada.ordemServicoId)

    const ehServico = entrada.tipo === 'SERVICO'
    const item = ehServico
      ? await this.catalogo.buscarServico(entrada.referenciaId)
      : await this.catalogo.buscarPeca(entrada.referenciaId)
    if (!item) {
      throw new RecursoNaoEncontrado(ehServico ? 'Serviço' : 'Peça', entrada.referenciaId)
    }
    if (!item.ativo) {
      throw new RegraDeNegocioViolada(`Serviço inativo não pode ser incluído: ${item.nome}.`)
    }

    diagnostico.adicionarItem({
      tipo: entrada.tipo,
      referenciaId: item.id,
      descricao: item.nome,
      precoUnitario: Dinheiro.deCentavos(item.precoCentavos),
      quantidade: entrada.quantidade,
    })
    await this.repositorio.salvar(diagnostico)
    return paraDTO(diagnostico)
  }
}

export class RemoverItemDoDiagnostico implements CasoDeUso<
  Omit<EntradaItemDoDiagnostico, 'quantidade'>,
  DiagnosticoDTO
> {
  constructor(private readonly repositorio: RepositorioDeDiagnosticos) {}

  async executar(entrada: Omit<EntradaItemDoDiagnostico, 'quantidade'>): Promise<DiagnosticoDTO> {
    const diagnostico = await diagnosticoDaOrdem(this.repositorio, entrada.ordemServicoId)
    diagnostico.removerItem(entrada.tipo, entrada.referenciaId)
    await this.repositorio.salvar(diagnostico)
    return paraDTO(diagnostico)
  }
}

/** Fecha o diagnóstico e envia os itens à Saga com `DiagnosticoConcluido`. */
export class ConcluirDiagnostico implements CasoDeUso<
  { ordemServicoId: string; observacoes?: string | null },
  DiagnosticoDTO
> {
  constructor(
    private readonly repositorio: RepositorioDeDiagnosticos,
    private readonly caixaDeSaida: CaixaDeSaida,
    private readonly unidadeDeTrabalho: UnidadeDeTrabalho
  ) {}

  executar(entrada: {
    ordemServicoId: string
    observacoes?: string | null
  }): Promise<DiagnosticoDTO> {
    return this.unidadeDeTrabalho.executar(async () => {
      const diagnostico = await diagnosticoDaOrdem(this.repositorio, entrada.ordemServicoId)
      diagnostico.concluir(entrada.observacoes)
      await this.repositorio.salvar(diagnostico)
      await this.caixaDeSaida.registrar(
        criarMensagem('DiagnosticoConcluido', contextoDe(diagnostico), {
          revisao: diagnostico.revisao,
          itens: diagnostico.itens.map(paraItemDeContrato),
          ...(diagnostico.observacoes ? { observacoes: diagnostico.observacoes } : {}),
        })
      )
      return paraDTO(diagnostico)
    })
  }
}

/** Registra a impossibilidade de diagnosticar; a Saga recebe `DiagnosticoFalhou`. */
export class RegistrarFalhaNoDiagnostico implements CasoDeUso<
  { ordemServicoId: string; motivo: string },
  DiagnosticoDTO
> {
  constructor(
    private readonly repositorio: RepositorioDeDiagnosticos,
    private readonly caixaDeSaida: CaixaDeSaida,
    private readonly unidadeDeTrabalho: UnidadeDeTrabalho
  ) {}

  executar(entrada: { ordemServicoId: string; motivo: string }): Promise<DiagnosticoDTO> {
    return this.unidadeDeTrabalho.executar(async () => {
      const diagnostico = await diagnosticoDaOrdem(this.repositorio, entrada.ordemServicoId)
      diagnostico.falhar(entrada.motivo)
      await this.repositorio.salvar(diagnostico)
      await this.caixaDeSaida.registrar(
        criarMensagem('DiagnosticoFalhou', contextoDe(diagnostico), {
          motivo: diagnostico.motivoDaFalha,
        })
      )
      return paraDTO(diagnostico)
    })
  }
}
