locals {
  labels = { managed-by = "terraform", app = "telemetry" }

  records = var.dns == null ? {} : {
    A    = hcloud_server.this.ipv4_address
    AAAA = hcloud_server.this.ipv6_address
  }
}

resource "hcloud_ssh_key" "this" {
  name       = var.name
  public_key = var.ssh_public_key
  labels     = local.labels
}

# The Kubernetes API (6443) stays closed on purpose. Use an SSH tunnel, see deploy/README.md.
resource "hcloud_firewall" "this" {
  name   = var.name
  labels = local.labels

  rule {
    description = "SSH"
    direction   = "in"
    protocol    = "tcp"
    port        = "22"
    source_ips  = var.ssh_allowed_cidrs
  }

  dynamic "rule" {
    for_each = { HTTP = "80", HTTPS = "443" }

    content {
      description = rule.key
      direction   = "in"
      protocol    = "tcp"
      port        = rule.value
      source_ips  = ["0.0.0.0/0", "::/0"]
    }
  }
}

resource "hcloud_server" "this" {
  name               = var.name
  server_type        = var.server_type
  location           = var.location
  image              = "ubuntu-24.04"
  ssh_keys           = [hcloud_ssh_key.this.id]
  firewall_ids       = [hcloud_firewall.this.id]
  backups            = var.backups
  delete_protection  = var.delete_protection
  rebuild_protection = var.delete_protection
  labels             = local.labels

  user_data = templatefile("${path.module}/templates/cloud-init.yaml.tftpl", {
    k3s_version          = var.k3s_version
    acme_email           = var.acme_email
    cert_manager_version = var.cert_manager_version
  })

  lifecycle {
    # These only matter for the first boot, and a change would replace the server together with its data.
    ignore_changes = [user_data, ssh_keys, image]
  }
}

resource "cloudflare_dns_record" "this" {
  for_each = local.records

  zone_id = var.dns.zone_id
  name    = var.dns.name
  type    = each.key
  content = each.value
  # 1 means automatic.
  ttl = 1
  # Not proxied, so that Let's Encrypt can reach the server for the HTTP challenge.
  proxied = false
}
