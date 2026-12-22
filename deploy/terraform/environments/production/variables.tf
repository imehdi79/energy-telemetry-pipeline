variable "host" {
  description = "Public host name of the dashboard."
  type        = string
}

variable "image_tag" {
  description = "Tag of the images in ghcr.io, that is a release without the leading v."
  type        = string

  validation {
    condition     = var.image_tag != "latest" && var.image_tag != ""
    error_message = "Pin a release such as 1.1.1, so that a rollback has something to go back to."
  }
}

variable "deploy_app" {
  description = "Set it to false for the first step from zero, when the cluster does not exist yet."
  type        = bool
  default     = true
}

variable "kubeconfig" {
  description = "Path of the kubeconfig of the cluster."
  type        = string
  default     = "kubeconfig"
}

variable "cluster_issuer" {
  description = "Name of the cert-manager ClusterIssuer that signs the certificate."
  type        = string
  default     = "letsencrypt"
}

variable "basic_auth_secret" {
  description = "Name of a secret in the namespace with the login for the dashboard. Empty: the chart generates one."
  type        = string
  default     = ""
  nullable    = false
}

variable "create_server" {
  description = "Create a Hetzner server with k3s. Leave it false when the server already exists."
  type        = bool
  default     = false
}

variable "hcloud_token" {
  description = "Token of the Hetzner project. Pass it as TF_VAR_hcloud_token, never in a file."
  type        = string
  default     = null
  sensitive   = true
}

variable "server_type" {
  description = "Hetzner server type with 4 GB of memory or more."
  type        = string
  default     = "cx23"
}

variable "location" {
  description = "Hetzner location."
  type        = string
  default     = "nbg1"
}

variable "ssh_public_key" {
  description = "Public key for the root user. Needed with create_server."
  type        = string
  default     = null
}

variable "ssh_allowed_cidrs" {
  description = "Networks that may connect to port 22. Needed with create_server."
  type        = list(string)
  default     = []
}

variable "acme_email" {
  description = "Mail address for Let's Encrypt. With create_server it also installs cert-manager."
  type        = string
  default     = null
}

variable "cloudflare_zone_id" {
  description = "Zone id, when Terraform should create the DNS records. Needs create_server."
  type        = string
  default     = null
}
