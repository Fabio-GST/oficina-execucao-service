# Contrato com o pipeline de deploy: o CD lê estes parâmetros para montar o
# ConfigMap do serviço, sem depender do state do Terraform.
locals {
  parametros = {
    "/oficina/${var.ambiente}/execucao/tabela"   = aws_dynamodb_table.dados.name
    "/oficina/${var.ambiente}/execucao/fila-url" = aws_sqs_queue.entrada.url
    "/oficina/${var.ambiente}/execucao/dlq-url"  = aws_sqs_queue.dlq.url
  }
}

resource "aws_ssm_parameter" "execucao" {
  for_each = local.parametros

  name  = each.key
  type  = "String"
  value = each.value
}
