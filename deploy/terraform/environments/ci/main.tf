# Installs the chart into a cluster that already exists. GitHub Actions uses it with k3d; it works with any
# local cluster that has the images with the tag "ci".
terraform {
  required_version = ">= 1.9"

  required_providers {
    helm = {
      source  = "hashicorp/helm"
      version = "3.3.0"
    }
  }
}

variable "kubeconfig" {
  description = "Path of the kubeconfig."
  type        = string
}

provider "helm" {
  kubernetes = {
    config_path = var.kubeconfig
  }
}

module "telemetry" {
  source = "../../modules/telemetry"

  values          = [file("${path.module}/../../../helm/telemetry/values-ci.yaml")]
  timeout_seconds = 480
}
