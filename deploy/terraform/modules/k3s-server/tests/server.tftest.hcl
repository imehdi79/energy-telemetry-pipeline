# Runs without an account: both providers are mocked.
mock_provider "hcloud" {
  mock_resource "hcloud_server" {
    defaults = {
      id           = "42"
      ipv4_address = "203.0.113.10"
      ipv6_address = "2001:db8::1"
    }
  }

  mock_resource "hcloud_ssh_key" {
    defaults = { id = "7" }
  }

  mock_resource "hcloud_firewall" {
    defaults = { id = "8" }
  }
}

mock_provider "cloudflare" {}

variables {
  ssh_public_key    = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIexample test"
  ssh_allowed_cidrs = ["198.51.100.0/24"]
}

run "defaults" {
  # Plan only: an apply would leave a server in the state, and its user_data is ignored after that.
  command = plan

  assert {
    condition = toset([
      for rule in hcloud_firewall.this.rule : "${rule.port} from ${join(" ", sort(rule.source_ips))}"
      ]) == toset([
      "22 from 198.51.100.0/24",
      "80 from 0.0.0.0/0 ::/0",
      "443 from 0.0.0.0/0 ::/0",
    ])
    error_message = "Only 22 (from the given networks), 80 and 443 may be open."
  }

  assert {
    condition     = hcloud_server.this.delete_protection && hcloud_server.this.rebuild_protection
    error_message = "The server holds the database, so it must be protected by default."
  }

  assert {
    condition     = strcontains(hcloud_server.this.user_data, "INSTALL_K3S_VERSION='${var.k3s_version}'")
    error_message = "cloud-init must install the pinned k3s version."
  }

  assert {
    condition     = can(yamldecode(hcloud_server.this.user_data))
    error_message = "cloud-init must be valid YAML."
  }

  assert {
    condition     = !strcontains(hcloud_server.this.user_data, "cert-manager")
    error_message = "cert-manager must only be installed when acme_email is set."
  }

  assert {
    condition     = length(cloudflare_dns_record.this) == 0
    error_message = "No DNS records without the dns variable."
  }
}

run "certificates_and_dns" {
  variables {
    acme_email = "ops@example.com"
    dns        = { zone_id = "zone", name = "telemetry.example.com" }
  }

  assert {
    condition = one([
      for file in yamldecode(hcloud_server.this.user_data).write_files :
      yamldecode(file.content).spec.acme.email if endswith(file.path, "/letsencrypt.yaml")
    ]) == "ops@example.com"
    error_message = "The ClusterIssuer must be valid YAML and carry the mail address."
  }

  assert {
    condition = one([
      for file in yamldecode(hcloud_server.this.user_data).write_files :
      yamldecode(file.content).spec.version if endswith(file.path, "/cert-manager.yaml")
    ]) == var.cert_manager_version
    error_message = "cert-manager must be pinned."
  }

  assert {
    condition = (
      cloudflare_dns_record.this["A"].content == "203.0.113.10" &&
      cloudflare_dns_record.this["AAAA"].content == "2001:db8::1"
    )
    error_message = "The DNS records must point at the server."
  }
}

run "rejects_bad_input" {
  command = plan

  variables {
    ssh_public_key    = "~/.ssh/id_ed25519.pub"
    ssh_allowed_cidrs = ["198.51.100.7"]
    k3s_version       = "latest"
  }

  expect_failures = [var.ssh_public_key, var.ssh_allowed_cidrs, var.k3s_version]
}
