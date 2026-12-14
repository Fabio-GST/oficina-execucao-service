import { randomUUID } from 'node:crypto'
import { executar } from '#tests/helpers/container'
import { comando, receber } from '#tests/helpers/armazem'
import { CriarServico } from '#modulos/servicos/use-cases/criar-servico'
import { CriarPeca } from '#modulos/estoque/use-cases/criar-peca'
import { ObterPeca } from '#modulos/estoque/use-cases/obter-peca'
import type { ItemDeContrato } from '#shared/use-cases/mensagem'

export const VEICULO = { placa: 'ABC1D23', marca: 'Fiat', modelo: 'Argo', ano: 2022 }

/** Catálogo mínimo: um serviço e duas peças com estoque. */
export async function semearCatalogo() {
  const troca = await executar(CriarServico, { nome: 'Troca de pastilhas', preco: 180 })
  const pastilha = await executar(CriarPeca, {
    nome: 'Pastilha de freio',
    preco: 129.9,
    quantidadeEstoque: 10,
    estoqueMinimo: 2,
  })
  const fluido = await executar(CriarPeca, {
    nome: 'Fluido de freio',
    preco: 45,
    quantidadeEstoque: 3,
    estoqueMinimo: 0,
  })
  return { troca, pastilha, fluido }
}

/** Entrega o comando `IniciarDiagnostico` de uma nova OS e devolve seus ids. */
export async function abrirDiagnostico(revisao = 1, ids = novaOrdem(), prioridade = 'NORMAL') {
  await receber(
    comando(
      'IniciarDiagnostico',
      ids.ordemServicoId,
      { revisao, prioridade, veiculo: VEICULO, descricaoDoProblema: 'Ruído ao frear' },
      ids.sagaId
    )
  )
  return ids
}

export function novaOrdem() {
  return { ordemServicoId: randomUUID(), sagaId: randomUUID() }
}

export const itemDePeca = (
  peca: { id: string; nome: string; preco: number },
  quantidade: number
): ItemDeContrato => ({
  tipo: 'PECA',
  referenciaId: peca.id,
  descricao: peca.nome,
  precoUnitarioCentavos: Math.round(peca.preco * 100),
  quantidade,
})

export const itemDeServico = (servico: {
  id: string
  nome: string
  preco: number
}): ItemDeContrato => ({
  tipo: 'SERVICO',
  referenciaId: servico.id,
  descricao: servico.nome,
  precoUnitarioCentavos: Math.round(servico.preco * 100),
  quantidade: 1,
})

/** Entrega `ReservarPecasEEnfileirar` para a OS. */
export function enfileirar(
  ids: { ordemServicoId: string; sagaId: string },
  itens: ItemDeContrato[],
  prioridade = 'NORMAL'
) {
  return receber(
    comando('ReservarPecasEEnfileirar', ids.ordemServicoId, { prioridade, itens }, ids.sagaId)
  )
}

/** Saldo atual da peça: [disponível, reservada]. */
export async function saldoDe(pecaId: string): Promise<[number, number]> {
  const peca = await executar(ObterPeca, pecaId)
  return [peca.quantidadeEstoque, peca.quantidadeReservada]
}
