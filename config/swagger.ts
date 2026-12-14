import path from 'node:path'
import url from 'node:url'

/**
 * Configuração do adonis-autoswagger. Gera a especificação OpenAPI a partir das
 * rotas e dos comentários dos controllers, servida em `/execucao/docs` (Swagger UI).
 */
const descricaoLinguagemUbiqua = `
**Execução Service** da oficina mecânica: catálogo de serviços, estoque de peças, diagnóstico e fila de execução.
É um dos três microsserviços do sistema (com o OS Service e o Billing Service) e participa da **Saga** da Ordem de Serviço.
As URLs REST seguem convenção em inglês; o domínio e esta documentação usam a **Linguagem Ubíqua** em português.

## Agregados

| Termo | Descrição |
| --- | --- |
| **Diagnostico** | Avaliação do veículo de uma OS; relaciona os serviços e as peças necessários. Uma renegociação abre nova revisão |
| **Execucao** | Reparo de uma OS aprovada e paga: entra na fila com as peças reservadas, é iniciada e finalizada |
| **Servico** | Item de catálogo (preço, tempo estimado, ativo/inativo) |
| **Peca** | Insumo de estoque com saldo disponível e reservado |
| **SolicitacaoDeCompra** | Pedido ao fornecedor quando o estoque fica abaixo do mínimo |

## Ciclos de vida

Diagnóstico: \`ABERTO\` → \`EM_ANDAMENTO\` → (\`CONCLUIDO\` | \`FALHOU\`); \`CANCELADO\` por compensação da Saga.

Execução: \`NA_FILA\` → \`EM_EXECUCAO\` → \`FINALIZADA\`; \`CANCELADA\` por compensação da Saga. A fila atende primeiro a prioridade \`ALTA\` e, dentro da mesma prioridade, a ordem de chegada.

## Mensagens (assíncrono, SNS + SQS)

Este serviço não é chamado por HTTP pelos outros serviços: recebe **comandos** do orquestrador da Saga e publica **eventos**.

| Recebe (comando) | Efeito | Responde (evento) |
| --- | --- | --- |
| \`IniciarDiagnostico\` | Abre o diagnóstico da OS | \`DiagnosticoIniciado\`, \`DiagnosticoConcluido\` ou \`DiagnosticoFalhou\` (ações do mecânico nesta API) |
| \`CancelarDiagnostico\` | Descarta o diagnóstico (compensação) | \`DiagnosticoCancelado\` |
| \`ReservarPecasEEnfileirar\` | Reserva todas as peças e põe a OS na fila, ou nada | \`ExecucaoEnfileirada\` ou \`ReservaDePecasFalhou\` |
| \`LiberarReservas\` | Devolve as peças e tira a OS da fila (compensação) | \`ReservasLiberadas\` |

O início e a conclusão do reparo, feitos nesta API, publicam \`ExecucaoIniciada\` e \`ExecucaoFinalizada\`.

## Mapeamento rota → domínio

| Rota | Conceito de domínio |
| --- | --- |
| \`/execucao/diagnoses\` | Diagnósticos pendentes |
| \`/execucao/work-orders/:id/diagnosis\` | Diagnóstico vigente da OS |
| \`/execucao/queue\` | Fila de execução |
| \`/execucao/work-orders/:id/execution\` | Execução da OS |
| \`/execucao/services\` | Serviço |
| \`/execucao/parts\` | Peça / Insumo |
| \`/execucao/purchase-orders\` | Solicitação de Compra |

## Autenticação

Todas as rotas exigem **JWT Bearer** (\`Authorization: Bearer <token>\`) com papel \`admin\`, emitido pelo OS Service em \`POST /auth/login\` e assinado em HS256 com o segredo compartilhado entre os serviços.

## Códigos de erro

| Código | Significado |
| --- | --- |
| \`RECURSO_NAO_ENCONTRADO\` | Entidade inexistente |
| \`VALIDACAO\` | Dados de entrada inválidos |
| \`REGRA_DE_NEGOCIO_VIOLADA\` | Transição ou operação não permitida no domínio |
| \`CONFLITO_DE_RECURSO\` | Duplicidade ou alteração concorrente do mesmo recurso |
`.trim()

export default {
  path: path.dirname(url.fileURLToPath(import.meta.url)) + '/../',
  title: 'Execução Service - Oficina Mecânica',
  version: '1.0.0',
  description: descricaoLinguagemUbiqua,
  tagIndex: 3,
  snakeCase: true,
  ignore: ['/execucao/swagger', '/execucao/docs', '/execucao', '/health', '/health/ready'],
  preferredPutPatch: 'PUT',
  common: {
    parameters: {},
    headers: {},
  },
  securitySchemes: {
    BearerAuth: {
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
    },
  },
  authMiddlewares: ['auth'],
  defaultSecurityScheme: 'BearerAuth',
  persistAuthorization: true,
}
