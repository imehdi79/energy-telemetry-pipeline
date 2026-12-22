output "url" {
  description = "Address of the dashboard."
  value       = "https://${var.host}"
}

output "server" {
  description = "Address of the new server and the commands to reach its cluster."
  value       = one(module.server[*])
}
