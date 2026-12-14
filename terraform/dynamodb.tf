# ---------------------------------------------------------------------------
# Banco de dados do Execução Service: uma tabela DynamoDB por ambiente, só
# deste serviço (nenhum outro lê ou grava aqui).
#
# Desenho de tabela única: chave `pk`/`sk` e um índice secundário global
# (`gsi1`) para as listagens. O mapa de chaves está no README.
# ---------------------------------------------------------------------------
resource "aws_dynamodb_table" "dados" {
  name         = "oficina-execucao-${var.ambiente}"
  billing_mode = "PAY_PER_REQUEST" # sem capacidade provisionada: custo zero parado
  hash_key     = "pk"
  range_key    = "sk"

  attribute {
    name = "pk"
    type = "S"
  }

  attribute {
    name = "sk"
    type = "S"
  }

  attribute {
    name = "gsi1pk"
    type = "S"
  }

  attribute {
    name = "gsi1sk"
    type = "S"
  }

  # Índice esparso: só entram os documentos que definem gsi1pk (listas de
  # serviços e peças, diagnósticos por status, fila de execução, caixa de saída).
  global_secondary_index {
    name            = "gsi1"
    hash_key        = "gsi1pk"
    range_key       = "gsi1sk"
    projection_type = "ALL"
  }

  # Mensagens já publicadas e ids de mensagens processadas expiram sozinhos.
  ttl {
    attribute_name = "expiraEm"
    enabled        = true
  }

  point_in_time_recovery {
    enabled = var.ambiente == "prod"
  }

  server_side_encryption {
    enabled = true
  }
}
