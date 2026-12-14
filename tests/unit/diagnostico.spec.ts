import { test } from '@japa/runner'
import { Dinheiro } from '#shared/entities/objetos-de-valor/dinheiro'
import { ErroDeValidacao, RegraDeNegocioViolada } from '#shared/entities/erros'
import {
  Diagnostico,
  StatusDiagnostico,
  type ItemDeDiagnostico,
} from '#modulos/diagnostico/entities/diagnostico'

function abrir(revisao = 1) {
  return Diagnostico.abrir({
    ordemServicoId: 'os-1',
    sagaId: 'saga-1',
    revisao,
    prioridade: 'NORMAL',
    veiculo: { placa: 'ABC1D23', marca: 'Fiat', modelo: 'Argo', ano: 2022 },
    descricaoDoProblema: 'Ruído ao frear',
  })
}

const pastilha = (quantidade = 2): ItemDeDiagnostico => ({
  tipo: 'PECA',
  referenciaId: 'peca-1',
  descricao: 'Pastilha de freio',
  precoUnitario: Dinheiro.deReais(129.9),
  quantidade,
})
const troca: ItemDeDiagnostico = {
  tipo: 'SERVICO',
  referenciaId: 'servico-1',
  descricao: 'Troca de pastilhas',
  precoUnitario: Dinheiro.deReais(180),
  quantidade: 1,
}

test.group('Diagnóstico', () => {
  test('nasce ABERTO, sem itens e com total zero', ({ assert }) => {
    const d = abrir()
    assert.equal(d.status, StatusDiagnostico.ABERTO)
    assert.lengthOf(d.itens, 0)
    assert.equal(d.total.centavos, 0)
    assert.isFalse(d.encerrado)
    assert.isNull(d.encerradoEm)
    assert.equal(d.veiculo.placa, 'ABC1D23')
    assert.equal(d.descricaoDoProblema, 'Ruído ao frear')
    assert.equal(d.prioridade, 'NORMAL')
    assert.instanceOf(d.abertoEm, Date)
  })

  test('revisão precisa ser inteiro positivo', ({ assert }) => {
    assert.throws(() => abrir(0), ErroDeValidacao)
    assert.throws(() => abrir(1.5), ErroDeValidacao)
  })

  test('só pode ser assumido quando ABERTO', ({ assert }) => {
    const d = abrir()
    d.assumir()
    assert.equal(d.status, StatusDiagnostico.EM_ANDAMENTO)
    assert.throws(() => d.assumir(), RegraDeNegocioViolada)
  })

  test('itens só entram com o diagnóstico em andamento', ({ assert }) => {
    const d = abrir()
    assert.throws(() => d.adicionarItem(troca), RegraDeNegocioViolada)
  })

  test('soma a quantidade do mesmo item e calcula o total', ({ assert }) => {
    const d = abrir()
    d.assumir()
    d.adicionarItem(troca)
    d.adicionarItem(pastilha(1))
    d.adicionarItem(pastilha(1))
    assert.lengthOf(d.itens, 2)
    assert.equal(d.itens[1].quantidade, 2)
    assert.equal(d.total.centavos, 18000 + 2 * 12990)
  })

  test('rejeita quantidade inválida', ({ assert }) => {
    const d = abrir()
    d.assumir()
    assert.throws(() => d.adicionarItem(pastilha(0)), ErroDeValidacao)
    assert.throws(() => d.adicionarItem(pastilha(1.5)), ErroDeValidacao)
  })

  test('remove item existente e recusa o que não consta', ({ assert }) => {
    const d = abrir()
    d.assumir()
    d.adicionarItem(troca)
    d.removerItem('SERVICO', 'servico-1')
    assert.lengthOf(d.itens, 0)
    assert.throws(() => d.removerItem('SERVICO', 'servico-1'), RegraDeNegocioViolada)
  })

  test('os itens expostos são cópias: alterar a lista não altera o agregado', ({ assert }) => {
    const d = abrir()
    d.assumir()
    d.adicionarItem(troca)
    d.itens[0].quantidade = 99
    d.itens.pop()
    assert.equal(d.itens[0].quantidade, 1)
  })

  test('conclui com itens, guardando as observações', ({ assert }) => {
    const d = abrir()
    d.assumir()
    d.adicionarItem(troca)
    d.concluir('  Pastilhas no limite  ')
    assert.equal(d.status, StatusDiagnostico.CONCLUIDO)
    assert.equal(d.observacoes, 'Pastilhas no limite')
    assert.isTrue(d.encerrado)
    assert.instanceOf(d.encerradoEm, Date)
  })

  test('não conclui sem itens nem fora de andamento', ({ assert }) => {
    const d = abrir()
    assert.throws(() => d.concluir(), RegraDeNegocioViolada)
    d.assumir()
    assert.throws(() => d.concluir(), RegraDeNegocioViolada)
  })

  test('conclusão sem observações deixa o campo nulo', ({ assert }) => {
    const d = abrir()
    d.assumir()
    d.adicionarItem(troca)
    d.concluir('   ')
    assert.isNull(d.observacoes)
  })

  test('falha exige motivo e não vale para diagnóstico encerrado', ({ assert }) => {
    const d = abrir()
    assert.throws(() => d.falhar('  '), ErroDeValidacao)
    d.falhar(' Veículo sem condições de teste ')
    assert.equal(d.status, StatusDiagnostico.FALHOU)
    assert.equal(d.motivoDaFalha, 'Veículo sem condições de teste')
    assert.throws(() => d.falhar('de novo'), RegraDeNegocioViolada)
  })

  test('cancelamento é idempotente e vale em qualquer status', ({ assert }) => {
    const d = abrir()
    d.assumir()
    d.cancelar()
    const encerradoEm = d.encerradoEm
    d.cancelar()
    assert.equal(d.status, StatusDiagnostico.CANCELADO)
    assert.strictEqual(d.encerradoEm, encerradoEm)
  })

  test('reconstitui preservando o estado', ({ assert }) => {
    const d = Diagnostico.reconstituir({
      id: 'diag-1',
      ordemServicoId: 'os-1',
      sagaId: 'saga-1',
      revisao: 2,
      prioridade: 'ALTA',
      veiculo: { placa: 'ABC1D23', marca: 'Fiat', modelo: 'Argo', ano: 2022 },
      descricaoDoProblema: 'x',
      status: StatusDiagnostico.EM_ANDAMENTO,
      itens: [troca],
      abertoEm: new Date('2026-12-01T10:00:00Z'),
    })
    assert.equal(d.id, 'diag-1')
    assert.equal(d.revisao, 2)
    assert.equal(d.sagaId, 'saga-1')
    assert.equal(d.total.centavos, 18000)
  })
})
