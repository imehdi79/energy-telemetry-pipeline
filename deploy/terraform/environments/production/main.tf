# One server with k3s and the pipeline on it. For a server that already runs k3s, leave create_server off.
terraform {
  required_version = ">= 1.9"

  required_providers {
    hcloud = {
      source  = "hetznercloud/hcloud"
      version = "1.72.0"
    }
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "5.30.0"
    }
    helm = {
      source  = "hashicorp/helm"
      version = "3.3.0"
    }
  }

  # The state holds no passwords, but it is the only record of what belongs to this deployment. Keep it in a
  # shared, versioned store: see "Remote state" in deploy/README.md.
}

provider "hcloud" {
  # Without a server to create, no token is needed, but the provider still checks the form of one.
  token = var.create_server ? var.hcloud_token : join("", [for _ in range(64) : "0"])
}

# Reads CLOUDFLARE_API_TOKEN from the environment.
provider "cloudflare" {}

provider "helm" {
  kubernetes = {
    config_path = var.kubeconfig
  }
}

module "server" {
  source = "../../modules/k3s-server"
  count  = var.create_server ? 1 : 0

  server_type       = var.server_type
  location          = var.location
  ssh_public_key    = var.ssh_public_key
  ssh_allowed_cidrs = var.ssh_allowed_cidrs
  acme_email        = var.acme_email
  dns               = var.cloudflare_zone_id == null ? null : { zone_id = var.cloudflare_zone_id, name = var.host }
}

module "telemetry" {
  source = "../../modules/telemetry"
  count  = var.deploy_app ? 1 : 0

  values = [
    yamlencode({
      image = { tag = var.image_tag }
      ingress = {
        enabled = true
        host    = var.host
        # The API has no login of its own. Without a secret, the chart generates the password.
        basicAuth = { enabled = true, existingSecret = var.basic_auth_secret }
        tls       = { enabled = true, clusterIssuer = var.cluster_issuer }
      }
      networkPolicy = { enabled = true }
    }),
    file("${path.module}/values.yaml"),
  ]
}
