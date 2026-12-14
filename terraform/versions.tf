terraform {
  required_version = ">= 1.5"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.80"
    }
  }

  # Estado remoto no mesmo bucket dos demais repositórios da oficina, com uma
  # chave por ambiente (oficina-execucao-service/<amb>.tfstate). Os valores vêm
  # de `-backend-config` para não fixar nomes aqui.
  backend "s3" {}
}

provider "aws" {
  region = var.regiao

  default_tags {
    tags = {
      projeto     = "oficina"
      repositorio = "oficina-execucao-service"
      ambiente    = var.ambiente
      gerenciado  = "terraform"
    }
  }
}
