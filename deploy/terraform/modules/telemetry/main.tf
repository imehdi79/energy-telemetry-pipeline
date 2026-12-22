resource "helm_release" "this" {
  name             = var.release_name
  namespace        = var.namespace
  create_namespace = true
  chart            = "${path.module}/../../../helm/telemetry"
  values           = var.values

  wait    = true
  timeout = var.timeout_seconds
  # Old revisions stay available for `helm rollback`.
  max_history = 10
}
