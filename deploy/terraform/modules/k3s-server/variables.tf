variable "name" {
  description = "Name of the server, the firewall and the SSH key."
  type        = string
  default     = "telemetry"
}

variable "server_type" {
  description = "Hetzner server type. It needs 4 GB of memory or more; the images exist for x86 and Arm."
  type        = string
  default     = "cx23"
}

variable "location" {
  description = "Hetzner location, for example nbg1, fsn1 or hel1."
  type        = string
  default     = "nbg1"
}

variable "ssh_public_key" {
  description = "Public key for the root user, in OpenSSH format."
  type        = string

  validation {
    condition     = can(regex("^(ssh-(ed25519|rsa)|ecdsa-sha2-nistp[0-9]+|sk-[a-z0-9@.-]+) ", var.ssh_public_key))
    error_message = "ssh_public_key must be a public key such as \"ssh-ed25519 AAAA...\", not a path or a private key."
  }
}

variable "ssh_allowed_cidrs" {
  description = "Networks that may connect to port 22."
  type        = list(string)

  validation {
    condition     = length(var.ssh_allowed_cidrs) > 0 && alltrue([for cidr in var.ssh_allowed_cidrs : can(cidrhost(cidr, 0))])
    error_message = "ssh_allowed_cidrs needs at least one network in CIDR form, such as 203.0.113.7/32."
  }
}

variable "k3s_version" {
  description = "Exact k3s release."
  type        = string
  default     = "v1.36.8+k3s1"

  validation {
    condition     = can(regex("^v1\\.[0-9]+\\.[0-9]+\\+k3s[0-9]+$", var.k3s_version))
    error_message = "k3s_version must be an exact release such as v1.36.8+k3s1."
  }
}

variable "acme_email" {
  description = "Mail address for Let's Encrypt. When set, cert-manager and a ClusterIssuer named letsencrypt are installed."
  type        = string
  default     = null
}

variable "cert_manager_version" {
  description = "Version of the cert-manager chart."
  type        = string
  default     = "v1.21.4"
}

variable "delete_protection" {
  description = "Makes Hetzner refuse to delete or rebuild the server, and with it the database."
  type        = bool
  default     = true
}

variable "backups" {
  description = "Daily backups of the whole disk by Hetzner, for an extra 20 % of the server price."
  type        = bool
  default     = true
}

variable "dns" {
  description = "Cloudflare zone id and full host name of the A and AAAA records. Null creates no records."
  type = object({
    zone_id = string
    name    = string
  })
  default = null
}
