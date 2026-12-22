# Runs without a cluster or an account: all providers are mocked.
mock_provider "helm" {}
mock_provider "hcloud" {}
mock_provider "cloudflare" {}

variables {
  host      = "telemetry.example.com"
  image_tag = "1.1.0"
}

run "the_dashboard_is_protected" {
  command = plan

  assert {
    condition     = output.url == "https://telemetry.example.com"
    error_message = "The dashboard must be served over HTTPS."
  }

  # The second document is values.yaml, which may override the first one.
  assert {
    condition = alltrue([
      yamldecode(module.telemetry[0].values[0]).ingress.basicAuth.enabled,
      yamldecode(module.telemetry[0].values[0]).ingress.tls.enabled,
      try(yamldecode(module.telemetry[0].values[1]).ingress, null) == null,
    ])
    error_message = "The API has no login, so the ingress must ask for a password over TLS."
  }
}

run "refuses_a_moving_tag" {
  command = plan

  variables {
    image_tag = "latest"
  }

  expect_failures = [var.image_tag]
}
