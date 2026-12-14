# Execução Service — Oficina Mecânica

Microsserviço de **catálogo, estoque, diagnóstico e fila de execução** da oficina mecânica
(FIAP Pós Tech SOAT — Tech Challenge Fase 4). É um dos três serviços do sistema:

| Serviço | Responsabilidade | Banco |
| --- | --- | --- |
| OS Service (`oficina-api`) | Clientes, veículos, Ordem de Serviço e **orquestrador da Saga** | MySQL (RDS) |
| Billing Service | Orçamento e pagamento (Mercado Pago) | PostgreSQL |
| **Execução Service** (este) | Serviços, peças/estoque, diagnóstico e fila de execução | **DynamoDB** |

Cada serviço tem repositório, banco, pipeline e deploy próprios. Nenhum lê o banco do outro: a
conversa entre eles é por **mensagens** (SNS + SQS). As decisões de arquitetura estão nos ADRs
0007 a 0012 e os contratos das mensagens em `docs/contratos`, ambos no repositório `oficina-api`.

## O que o serviço faz

```mermaid
flowchart LR
  subgraph OS["OS Service (orquestrador)"]
    saga[Saga da OS]
  end
  topico[(SNS oficina-eventos-amb)]
  fila[(SQS oficina-execucao-amb)]
  dlq[(DLQ)]
  subgraph EXEC["Execução Service"]
    consumidor[Consumidor idempotente]
    dominio[Diagnóstico · Fila de execução<br/>Serviços · Estoque]
    saida[Caixa de saída]
    api[API REST /execucao]
  end
  banco[(DynamoDB oficina-execucao-amb)]
  mecanico([Mecânico / admin])

  saga -- comandos --> topico
  topico -- filtro por tipo --> fila
  fila --> consumidor --> dominio
  fila -. 5 tentativas .-> dlq
  mecanico -- JWT admin --> api --> dominio
  dominio <--> banco
  dominio --> saida --> topico
  topico -- eventos --> saga
```

1. O orquestrador envia `IniciarDiagnostico`; a OS aparece na lista de diagnósticos do mecânico.
2. O mecânico assume, relaciona serviços e peças (com o preço vigente) e conclui. O serviço publica
   `DiagnosticoConcluido` com os itens, que viram o orçamento no Billing.
3. Com o orçamento aprovado e **pago**, o orquestrador envia `ReservarPecasEEnfileirar`. Em uma única
   transação o serviço reserva **todas** as peças e põe a OS na fila (`ExecucaoEnfileirada`) — ou não
   reserva nenhuma e responde `ReservaDePecasFalhou`, o que dispara a compensação (estorno).
4. O mecânico inicia e finaliza o reparo; a finalização dá baixa nas peças e publica
   `ExecucaoFinalizada`.

### Participação na Saga

| Recebe (comando) | Efeito | Publica (evento) |
| --- | --- | --- |
| `IniciarDiagnostico` | Abre o diagnóstico da OS (uma revisão por renegociação) | `DiagnosticoIniciado`, `DiagnosticoConcluido` ou `DiagnosticoFalhou`, pelas ações do mecânico |
| `CancelarDiagnostico` | **Compensação:** descarta o diagnóstico | `DiagnosticoCancelado` |
| `ReservarPecasEEnfileirar` | Reserva tudo e enfileira, ou nada | `ExecucaoEnfileirada` ou `ReservaDePecasFalhou` |
| `LiberarReservas` | **Compensação:** devolve as peças e tira da fila | `ReservasLiberadas` |
| — (API) | Início e conclusão do reparo | `ExecucaoIniciada`, `ExecucaoFinalizada` |

Garantias que sustentam a Saga (ADR 0010):

- **Caixa de saída (outbox):** a mensagem é gravada na mesma transação que altera o agregado e
  publicada depois por um laço em segundo plano. Não existe estado alterado sem mensagem.
- **Consumidor idempotente:** o `id` de cada mensagem processada é gravado junto com o efeito. A fila
  entrega ao menos uma vez; a reentrega é descartada.
- **Comandos idempotentes também por negócio:** repetir `IniciarDiagnostico`, `ReservarPecasEEnfileirar`
  ou uma compensação não duplica diagnóstico nem reserva, e as compensações respondem mesmo quando
  não há o que desfazer, para o orquestrador nunca ficar esperando.
- **Controle otimista de concorrência:** cada documento tem `versao`; duas alterações simultâneas do
  mesmo saldo não se sobrescrevem — uma falha e é reprocessada.
- **DLQ:** depois de 5 tentativas a mensagem vai para a fila morta, com alarme no CloudWatch.

## Arquitetura do código

AdonisJS 6 + TypeScript, **Clean Architecture** por módulo, com a regra de dependência verificada
por lint (`eslint-plugin-boundaries`) e por teste (`tests/unit/arquitetura`).

```
app/
  modulos/
    servicos/      catálogo de serviços
    estoque/       peças, saldo disponível/reservado, compras
    diagnostico/   diagnóstico da OS (itens que originam o orçamento)
    execucao/      fila de execução e reparo
      entities/            agregados e regras de negócio
      use-cases/           casos de uso e portas
      interface-adapters/  controllers, repositórios, ACL, manipuladores de mensagem
      frameworks-drivers/  composition root (fabrica.ts), validadores
  shared/
    use-cases/           portas: armazém de documentos, caixa de saída, processador de mensagens
    interface-adapters/  repositório base (concorrência otimista), outbox sobre o armazém
    frameworks-drivers/  DynamoDB, armazém em memória, SNS, SQS, New Relic, JWT
  politicas/       reações internas a eventos de domínio (estoque mínimo → compra)
providers/         ligação da persistência, da mensageria e dos módulos ao container
```

Os módulos só se falam por **adaptadores anticorrupção** (`gateways/acl`): o Diagnóstico enxerga o
catálogo por `PortalDeCatalogo`; a Execução mexe no estoque por `PortalDeEstoque`.

### Modelo de dados (DynamoDB, tabela única)

Tabela `oficina-execucao-<amb>`: chave `pk`/`sk`, índice global `gsi1` (`gsi1pk`/`gsi1sk`) e TTL em
`expiraEm`.

| Documento | `pk` | `sk` | `gsi1pk` → ordenação |
| --- | --- | --- | --- |
| Serviço | `SERVICO#<id>` | `DADOS` | `SERVICOS` |
| Peça | `PECA#<id>` | `DADOS` | `PECAS` |
| Solicitação de compra | `COMPRA#<id>` | `DADOS` | `COMPRAS` |
| Diagnóstico | `OS#<osId>` | `DIAGNOSTICO#<revisão>` | `DIAGNOSTICOS#<status>` → abertura |
| Execução | `OS#<osId>` | `EXECUCAO` | `FILA_DE_EXECUCAO` → prioridade e chegada (só as ativas) |
| Mensagem a publicar | `SAIDA#<id>` | `MENSAGEM` | `SAIDA#PENDENTE` → ordem de registro (sai ao publicar) |
| Mensagem processada | `PROCESSADA#<id>` | `MENSAGEM` | — (expira em 14 dias) |

Uma Unidade de Trabalho acumula as escritas de um caso de uso e as envia em **uma**
`TransactWriteItems`: reserva de peças, execução, mensagem de saída e marca de idempotência são
confirmadas juntas ou nenhuma é.

## API

Todas as rotas ficam sob `/execucao` (é assim que o Ingress do ambiente encaminha para este serviço)
e exigem `Authorization: Bearer <JWT>` com papel `admin`, emitido pelo OS Service. Documentação
interativa em `/execucao/docs` (OpenAPI em `/execucao/swagger`).

| Rota | Descrição |
| --- | --- |
| `GET /execucao/diagnoses?status=` | Diagnósticos pendentes ou por status |
| `GET /execucao/work-orders/:id/diagnosis` | Diagnóstico vigente da OS |
| `POST /execucao/work-orders/:id/diagnosis/start` | Mecânico assume |
| `POST` · `DELETE /execucao/work-orders/:id/diagnosis/items…` | Inclui / remove serviço ou peça |
| `POST /execucao/work-orders/:id/diagnosis/completion` · `/failure` | Conclui ou registra falha |
| `GET /execucao/queue` | Fila de execução com a posição de cada OS |
| `GET /execucao/work-orders/:id/execution` | Execução da OS |
| `POST /execucao/work-orders/:id/execution/start` · `/completion` | Inicia / finaliza o reparo |
| `/execucao/services…` | Catálogo de serviços |
| `/execucao/parts…` · `/execucao/purchase-orders/:id/receive` | Peças, estoque e compras |
| `GET /health` · `GET /health/ready` | Liveness e readiness (fora do prefixo: usados pelas probes) |

## Rodando localmente

Requer Node.js 24. Sem AWS nem Docker, com persistência e mensageria **em memória**:

```bash
npm ci
cp .env.example .env      # preencha APP_KEY (node ace generate:key) e JWT_SECRET
npm run dev               # http://localhost:3334/execucao/docs
```

Para usar DynamoDB/SNS/SQS (AWS ou LocalStack), troque `ARMAZEM_DRIVER=dynamodb` e
`MENSAGERIA_DRIVER=aws` no `.env` e informe tabela, tópico e fila.

| Variável | Para quê |
| --- | --- |
| `ARMAZEM_DRIVER` | `memoria` (padrão) ou `dynamodb` |
| `DYNAMODB_TABELA` | Tabela do serviço (driver `dynamodb`) |
| `MENSAGERIA_DRIVER` | `memoria` (padrão) ou `aws` |
| `SNS_TOPICO_ARN` · `SQS_FILA_URL` | Tópico de eventos e fila do serviço (driver `aws`) |
| `SQS_DLQ_URL` | DLQ do serviço, medida para a telemetria (opcional) |
| `JWT_SECRET` | Mesmo segredo do OS Service, que emite os tokens |
| `NEW_RELIC_LICENSE_KEY` | Opcional; vazio desliga o agente e a propagação de trace |

## Testes e qualidade

```bash
npm run lint            # ESLint + fronteiras de camadas
npm run typecheck
npm run test:ci         # unit + integration + functional
npm run coverage:sonar  # cobertura (lcov) medida sobre o build; falha abaixo de 90%
```

- **Unitários:** agregados, objetos de valor, armazém em memória e adaptador DynamoDB (o mesmo
  conjunto de testes de comportamento roda nos dois), unidade de trabalho, outbox, consumidor
  idempotente, adaptadores SNS/SQS e laço de segundo plano.
- **Integração:** casos de uso resolvidos pelo container, com os comandos da Saga entregues como a
  fila entregaria.
- **Funcionais:** API HTTP e o **fluxo da Saga de ponta a ponta dentro do serviço**
  (`tests/functional/fluxo-da-saga.spec.ts`): caminho feliz e falha com compensação.
- **Contrato:** toda mensagem publicada nos testes é validada contra o JSON Schema compartilhado
  (`tests/contratos/mensagens.schema.json`, cópia do contrato do `oficina-api` — atualize as duas
  juntas).

A análise estática e o Quality Gate rodam no **SonarCloud** a cada PR (`.github/workflows/ci.yml`).

### Evidência de cobertura

Medida em 14/12/2026 com `npm run coverage:sonar` sobre o build compilado (213 testes):

| Métrica | Cobertura |
| --- | --- |
| Linhas | **99,18%** |
| Instruções | 99,18% |
| Funções | 99,18% |
| Ramos | 97,16% |

O CI repete essa medição a cada PR e push. Ele falha se a cobertura de linhas ficar abaixo de
90%, publica o `lcov.info` como artefato (`cobertura-lcov`) e o envia ao SonarCloud, onde o
Quality Gate também precisa passar. O requisito da Fase 4 é de 80%.

## Infraestrutura e deploy

| Pasta | Conteúdo |
| --- | --- |
| `terraform/` | Tabela DynamoDB, fila SQS + DLQ, assinatura no tópico SNS com filtro por `tipo`, alarme da DLQ e parâmetros no SSM. Um state por ambiente. |
| `k8s/` | Kustomize (`base` + overlays `hml`/`prod`): Deployment, Service `ClusterIP`, Ingress, HPA e ConfigMap. |
| `.github/workflows/ci.yml` | Lint, typecheck, testes, cobertura, SonarCloud, build da imagem, validação de manifestos e Terraform. |
| `.github/workflows/cd.yml` | `homolog` → hml, `main` → prod: imagem no GHCR, `terraform apply`, deploy no EKS e smoke test. |

O serviço depende do repositório `oficina-infra-k8s` (cluster EKS, namespaces, Traefik por namespace,
API Gateway, tópico SNS e parâmetros no SSM). O Ingress **não** define `ingressClassName`: o Traefik
de cada namespace atende apenas os Ingress sem classe do próprio namespace.

No AWS Academy Learner Lab não há IAM próprio (nem OIDC, nem IRSA): o pipeline usa as credenciais
temporárias da sessão e os pods usam a role do nó para acessar DynamoDB, SQS e SNS.

### Configuração do repositório no GitHub

| Onde | Nome | Valor |
| --- | --- | --- |
| Secrets (environments `hml` e `prod`) | `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` | Credenciais da sessão do Learner Lab (renovar a cada sessão) |
| Secrets (environments) | `APP_KEY`, `JWT_SECRET` | `JWT_SECRET` igual ao do OS Service |
| Secrets (environments) | `NEW_RELIC_LICENSE_KEY` | Opcional |
| Secret do repositório | `SONAR_TOKEN` | Token do SonarCloud |
| Variables | `SONAR_ORGANIZATION`, `SONAR_PROJECT_KEY` | Organização e chave do projeto no SonarCloud |
| Variables | `TF_STATE_BUCKET`, `TF_LOCK_TABLE` | Bucket e tabela de lock do state (os mesmos dos outros repositórios) |

Branches `main` e `homolog` protegidas: merge só por Pull Request, com os checks do CI aprovados.

## Observabilidade

Mesma stack da Fase 3 (New Relic): logs JSON com `x-request-id`, APM e o agente carregado por
`NODE_OPTIONS`. Para o **rastreamento distribuído** atravessar a fila, o contexto do trace
(`traceparent`, `tracestate`, `newrelic`) é capturado quando a mensagem entra na caixa de saída,
viaja como atributo da mensagem no SNS/SQS e é retomado no consumidor como continuação do mesmo
trace.

A cada minuto, o laço `filas` mede a fila do serviço e a sua DLQ (`GetQueueAttributes`) e registra
o evento `FilaDeMensagens { servico: 'execucao', fila, visiveis, emProcessamento }`. O dashboard e
os alertas de **mensagens na DLQ** e **fila acumulando** ficam no repositório `oficina-api`
([`docs/observabilidade`](https://github.com/Fabio-GST/oficina-api/tree/homolog/docs/observabilidade)).
A URL da DLQ chega pelo ConfigMap `oficina-infra` (`SQS_DLQ_URL`, lida do SSM pelo CD); a DLQ
também tem um alarme do CloudWatch criado pelo Terraform deste repositório.
