output "url" {
  description = "Address of the dashboard."
  value       = "https://${var.host}"
}

output "show_password" {
  description = "Command that prints the generated password of the user telemetry."
  value       = var.basic_auth_secret == "" ? "kubectl -n telemetry get secret telemetry-basic-auth -o jsonpath='{.data.password}' | base64 -d" : null
}

output "server" {
  description = "Address of the new server and the commands to reach its cluster."
  value       = one(module.server[*])
}
