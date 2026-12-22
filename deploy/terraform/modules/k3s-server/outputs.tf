output "ipv4_address" {
  description = "Public IPv4 address of the server."
  value       = hcloud_server.this.ipv4_address
}

output "ipv6_address" {
  description = "Public IPv6 address of the server."
  value       = hcloud_server.this.ipv6_address
}

output "fetch_kubeconfig" {
  description = "Command that writes the kubeconfig to ./kubeconfig. It points at 127.0.0.1:6443, the end of the SSH tunnel."
  value       = "ssh root@${hcloud_server.this.ipv4_address} 'cloud-init status --wait > /dev/null; cat /etc/rancher/k3s/k3s.yaml' > kubeconfig && chmod 600 kubeconfig"
}

output "open_tunnel" {
  description = "Command that forwards the Kubernetes API to this machine."
  value       = "ssh -N -L 6443:127.0.0.1:6443 root@${hcloud_server.this.ipv4_address}"
}
