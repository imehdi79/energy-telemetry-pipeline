output "namespace" {
  description = "Namespace of the release."
  value       = helm_release.this.namespace
}

output "release_name" {
  description = "Name of the Helm release."
  value       = helm_release.this.name
}

output "values" {
  description = "Values the release was installed with, for tests."
  value       = helm_release.this.values
}
