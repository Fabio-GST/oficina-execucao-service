import { test } from '@japa/runner'
import { RegraDeNegocioViolada } from '#shared/entities/erros'
import {
  Execucao,
  StatusExecucao,
  somarPecas,
  type ItemDeExecucao,
} from '#modulos/execucao/entities/execucao'

const itens: ItemDeExecucao[] = [
  { tipo: 'SERVICO', referenciaId: 's-1', descricao: 'Troca de pastilhas', quantidade: 1 },
  { tipo: 'PECA', referenciaId: 'p-1', descricao: 'Pastilha', quantidade: 2 },
  { tipo: 'PECA', referenciaId: 'p-2', descricao: 'Fluido', quantidade: 1 },
  { tipo: 'PECA', referenciaId: 'p-1', descricao: 'Pastilha', quantidade: 2 },
]

const enfileirar = (prioridade = 'NORMAL') =>
  Execucao.enfileirar({ ordemServicoId: 'os-1', sagaId: 'saga-1', prioridade, itens })

test.group('Execução', () => {
  test('entra NA_FILA com os itens e as peças somadas por peça', ({ assert }) => {
    const e = enfileirar()
    assert.equal(e.status, StatusExecucao.NA_FILA)
    assert.isTrue(e.ativa)
    assert.lengthOf(e.itens, 4)
    assert.deepEqual(e.pecas, [
      { pecaId: 'p-1', descricao: 'Pastilha', quantidade: 4 },
      { pecaId: 'p-2', descricao: 'Fluido', quantidade: 1 },
    ])
    assert.isNull(e.iniciadaEm)
    assert.isNull(e.finalizadaEm)
    assert.equal(e.sagaId, 'saga-1')
    assert.equal(e.prioridade, 'NORMAL')
  })

  test('não enfileira sem itens', ({ assert }) => {
    assert.throws(
      () =>
        Execucao.enfileirar({ ordemServicoId: 'os', sagaId: 's', prioridade: 'NORMAL', itens: [] }),
      RegraDeNegocioViolada
    )
  })

  test('somarPecas ignora serviços', ({ assert }) => {
    assert.deepEqual(somarPecas([itens[0]]), [])
  })

  test('prioridade ALTA fica à frente; na mesma prioridade vale a chegada', ({ assert }) => {
    const base = {
      ordemServicoId: 'os',
      sagaId: 's',
      itens,
      status: StatusExecucao.NA_FILA,
    }
    const normalAntiga = Execucao.reconstituir({
      ...base,
      id: 'a',
      prioridade: 'NORMAL',
      enfileiradaEm: new Date('2026-12-01T08:00:00Z'),
    })
    const normalNova = Execucao.reconstituir({
      ...base,
      id: 'b',
      prioridade: 'NORMAL',
      enfileiradaEm: new Date('2026-12-01T09:00:00Z'),
    })
    const altaNova = Execucao.reconstituir({
      ...base,
      id: 'c',
      prioridade: 'ALTA',
      enfileiradaEm: new Date('2026-12-01T10:00:00Z'),
    })
    const ordenadas = [normalNova, altaNova, normalAntiga]
      .sort((x, y) => (x.ordemNaFila < y.ordemNaFila ? -1 : 1))
      .map((e) => e.id)
    assert.deepEqual(ordenadas, ['c', 'a', 'b'])
  })

  test('ciclo de vida: fila → em execução → finalizada', ({ assert }) => {
    const e = enfileirar()
    e.iniciar()
    assert.equal(e.status, StatusExecucao.EM_EXECUCAO)
    assert.instanceOf(e.iniciadaEm, Date)
    assert.isTrue(e.ativa)
    e.finalizar()
    assert.equal(e.status, StatusExecucao.FINALIZADA)
    assert.instanceOf(e.finalizadaEm, Date)
    assert.isFalse(e.ativa)
  })

  test('transições inválidas são recusadas', ({ assert }) => {
    const e = enfileirar()
    assert.throws(() => e.finalizar(), RegraDeNegocioViolada)
    e.iniciar()
    assert.throws(() => e.iniciar(), RegraDeNegocioViolada)
    e.finalizar()
    assert.throws(() => e.cancelar(), RegraDeNegocioViolada)
    assert.throws(() => e.reenfileirar({ prioridade: 'ALTA', itens }), RegraDeNegocioViolada)
  })

  test('cancelada por compensação pode voltar à fila com novos itens', ({ assert }) => {
    const e = enfileirar()
    e.iniciar()
    e.cancelar()
    assert.equal(e.status, StatusExecucao.CANCELADA)
    assert.isFalse(e.ativa)

    assert.throws(() => e.reenfileirar({ prioridade: 'ALTA', itens: [] }), RegraDeNegocioViolada)
    e.reenfileirar({ prioridade: 'ALTA', itens: [itens[2]] })
    assert.equal(e.status, StatusExecucao.NA_FILA)
    assert.equal(e.prioridade, 'ALTA')
    assert.isNull(e.iniciadaEm)
    assert.deepEqual(e.pecas, [{ pecaId: 'p-2', descricao: 'Fluido', quantidade: 1 }])
  })
})
