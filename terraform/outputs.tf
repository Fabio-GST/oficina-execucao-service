output "tabela" {
  description = "Tabela DynamoDB do serviço."
  value       = aws_dynamodb_table.dados.name
}

output "fila_url" {
  description = "URL da fila SQS de entrada."
  value       = aws_sqs_queue.entrada.url
}

output "dlq_url" {
  description = "URL da DLQ."
  value       = aws_sqs_queue.dlq.url
}

output "topico_arn" {
  description = "Tópico SNS de eventos do ambiente (criado pelo oficina-infra-k8s)."
  value       = local.topico_arn
}
