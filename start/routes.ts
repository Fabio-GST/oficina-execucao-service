/*
|--------------------------------------------------------------------------
| Routes file
|--------------------------------------------------------------------------
|
| Rotas REST do Execução Service. Todas ficam sob o prefixo `/execucao`, que é
| como o Ingress do ambiente encaminha o tráfego para este serviço (sem
| reescrita de caminho). As URLs seguem a convenção em inglês; o código de
| domínio por trás é escrito na Linguagem Ubíqua em português.
|
*/

import router from '@adonisjs/core/services/router'
import AutoSwagger from 'adonis-autoswagger'
import { middleware } from '#start/kernel'
import swagger from '#config/swagger'
import { obterEspecificacao } from '#start/documentacao'

const ServicosController = () =>
  import('#modulos/servicos/interface-adapters/controllers/servicos_controller')
const PecasController = () =>
  import('#modulos/estoque/interface-adapters/controllers/pecas_controller')
const DiagnosticosController = () =>
  import('#modulos/diagnostico/interface-adapters/controllers/diagnosticos_controller')
const ExecucoesController = () =>
  import('#modulos/execucao/interface-adapters/controllers/execucoes_controller')

const HealthController = () => import('#controllers/health_controller')

export const PREFIXO = '/execucao'

/*
| Healthcheck: `/health` é o liveness (processo responde); `/health/ready` é o
| readiness (lê a base de dados) usado pelo Kubernetes antes de rotear tráfego.
| Ficam na raiz porque são chamados direto no pod, não pelo Ingress.
*/
router.get('/health', [HealthController, 'liveness'])
router.get('/health/ready', [HealthController, 'readiness'])

/*
| Documentação OpenAPI / Swagger UI (ver `start/documentacao.ts`).
*/
router
  .group(() => {
    router.get('/', async () => ({
      servico: 'Execução Service - Oficina Mecânica',
      documentacao: `${PREFIXO}/docs`,
    }))
    router.get('/swagger', () => obterEspecificacao())
    router.get('/docs', async () => AutoSwagger.default.ui(`${PREFIXO}/swagger`, swagger))
  })
  .prefix(PREFIXO)

/*
| Rotas administrativas: JWT válido (emitido pelo OS Service) E papel `admin`
*/
router
  .group(() => {
    // Diagnóstico (endereçado pela Ordem de Serviço)
    router.get('/diagnoses', [DiagnosticosController, 'index'])
    router.get('/work-orders/:id/diagnosis', [DiagnosticosController, 'show'])
    router.post('/work-orders/:id/diagnosis/start', [DiagnosticosController, 'assumir'])
    router.post('/work-orders/:id/diagnosis/items', [DiagnosticosController, 'adicionarItem'])
    router.delete('/work-orders/:id/diagnosis/items/:tipo/:referenciaId', [
      DiagnosticosController,
      'removerItem',
    ])
    router.post('/work-orders/:id/diagnosis/completion', [DiagnosticosController, 'concluir'])
    router.post('/work-orders/:id/diagnosis/failure', [DiagnosticosController, 'falhar'])

    // Fila de execução
    router.get('/queue', [ExecucoesController, 'index'])
    router.get('/work-orders/:id/execution', [ExecucoesController, 'show'])
    router.post('/work-orders/:id/execution/start', [ExecucoesController, 'iniciar'])
    router.post('/work-orders/:id/execution/completion', [ExecucoesController, 'finalizar'])

    // Serviços
    router.get('/services', [ServicosController, 'index'])
    router.post('/services', [ServicosController, 'store'])
    router.get('/services/:id', [ServicosController, 'show'])
    router.put('/services/:id', [ServicosController, 'update'])
    router.patch('/services/:id/deactivate', [ServicosController, 'inativar'])
    router.patch('/services/:id/activate', [ServicosController, 'reativar'])
    router.patch('/services/:id/estimated-time', [ServicosController, 'definirTempoEstimado'])
    router.delete('/services/:id', [ServicosController, 'destroy'])

    // Peças / Estoque
    router.get('/parts', [PecasController, 'index'])
    router.post('/parts', [PecasController, 'store'])
    router.get('/parts/:id', [PecasController, 'show'])
    router.put('/parts/:id', [PecasController, 'update'])
    router.patch('/parts/:id/stock', [PecasController, 'ajustarEstoque'])
    router.patch('/parts/:id/minimum-stock', [PecasController, 'definirEstoqueMinimo'])
    router.post('/parts/:id/reservations', [PecasController, 'reservar'])
    router.post('/parts/:id/usage', [PecasController, 'utilizar'])
    router.post('/parts/:id/purchase-orders', [PecasController, 'solicitarCompra'])
    router.post('/purchase-orders/:id/receive', [PecasController, 'receberCompra'])
    router.delete('/parts/:id', [PecasController, 'destroy'])
  })
  .prefix(PREFIXO)
  .use([middleware.auth(), middleware.papel({ papeis: ['admin'] })])
