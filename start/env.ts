/*
|--------------------------------------------------------------------------
| Environment variables service
|--------------------------------------------------------------------------
|
| The `Env.create` method creates an instance of the Env service. The
| service validates the environment variables and also cast values
| to JavaScript data types.
|
*/

import { Env } from '@adonisjs/core/env'

export default await Env.create(new URL('../', import.meta.url), {
  NODE_ENV: Env.schema.enum(['development', 'production', 'test'] as const),
  PORT: Env.schema.number(),
  APP_KEY: Env.schema.string(),
  HOST: Env.schema.string({ format: 'host' }),
  LOG_LEVEL: Env.schema.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']),

  /*
  |----------------------------------------------------------
  | Persistência: "dynamodb" (padrão) ou "memoria" (testes e
  | desenvolvimento sem infraestrutura).
  |----------------------------------------------------------
  */
  ARMAZEM_DRIVER: Env.schema.enum.optional(['dynamodb', 'memoria'] as const),
  DYNAMODB_TABELA: Env.schema.string.optional(),

  /*
  |----------------------------------------------------------
  | Mensageria: "aws" (SNS + SQS) ou "memoria" (sem broker).
  |----------------------------------------------------------
  */
  MENSAGERIA_DRIVER: Env.schema.enum.optional(['aws', 'memoria'] as const),
  SNS_TOPICO_ARN: Env.schema.string.optional(),
  SQS_FILA_URL: Env.schema.string.optional(),
  SQS_DLQ_URL: Env.schema.string.optional(),
  AWS_REGION: Env.schema.string.optional(),

  /*
  |----------------------------------------------------------
  | JWT: mesmo segredo do OS Service e da Function de CPF.
  |----------------------------------------------------------
  */
  JWT_SECRET: Env.schema.string(),
  JWT_EXPIRES_IN: Env.schema.string.optional(),

  /*
  |----------------------------------------------------------
  | Observabilidade (New Relic). Sem a license key o agente e a
  | telemetria de negócio ficam desligados (local e testes).
  |----------------------------------------------------------
  */
  NEW_RELIC_LICENSE_KEY: Env.schema.string.optional(),
  NEW_RELIC_APP_NAME: Env.schema.string.optional(),
})
