# Deployment

| Path                     | What it is                                                                       |
| ------------------------ | -------------------------------------------------------------------------------- |
| `helm/telemetry`         | The chart: all services, and optionally the brokers, the database and monitoring |
| `helm/telemetry/files`   | Alert rules and Grafana dashboard, also used by `docker-compose.yml`             |
| `observability`          | Prometheus and Grafana config for Docker Compose, tests of the alert rules       |
| `terraform/modules`      | `k3s-server` (Hetzner, k3s, DNS) and `telemetry` (the Helm release)              |
| `terraform/environments` | `ci` (a cluster that exists) and `production` (one server)                       |

**What is proven, and what is not.** On every push, GitHub Actions installs the chart with Terraform into a
k3d cluster, upgrades it and checks that readings arrive. The server module is only tested with mocked
providers. CI never applies `environments/production`, and nothing here claims that a production deployment
is running.

The images have to be in the registry first: pushing a tag such as `v1.0.0` runs the release workflow. New
packages on ghcr.io are private, so make the four images public once, or set `image.pullSecrets`.

## To a server that already runs k3s

You need about 2 GB of free memory, 25 GB of disk, a DNS record for the host name that points at the server,
and cert-manager with a `ClusterIssuer`.

With Terraform:

```bash
cd deploy/terraform/environments/production
cp existing-server.tfvars.example terraform.tfvars   # host, image_tag, kubeconfig, cluster_issuer
terraform init
terraform apply
```

Or with Helm alone:

```bash
helm upgrade --install telemetry deploy/helm/telemetry \
  --namespace telemetry --create-namespace --wait --timeout 15m \
  --set image.tag=1.0.0 \
  --set ingress.enabled=true,ingress.host=telemetry.example.com \
  --set ingress.tls.enabled=true,ingress.tls.clusterIssuer=letsencrypt \
  --set networkPolicy.enabled=true
helm test telemetry --namespace telemetry
```

### Another reverse proxy owns ports 80 and 443

For example a Traefik in Docker on the same server. Install k3s with `--disable traefik --disable servicelb`, so
that it leaves these ports alone, and publish the dashboard on a port of the node instead of an ingress:

```bash
  --set ingress.enabled=false --set dashboard.service.type=NodePort,dashboard.service.nodePort=30080
```

Then route the host name in that proxy to `http://<address of the server>:30080` and let it handle TLS. The
port listens on every address of the server, so close 30080 in the firewall for everyone else.

## From zero

The first step creates the server, the second installs the application. They are separate because the cluster
has to exist before Terraform can talk to it.

```bash
cd deploy/terraform/environments/production
cp new-server.tfvars.example terraform.tfvars
export TF_VAR_hcloud_token=...        # Hetzner project, read and write
export CLOUDFLARE_API_TOKEN=...       # only with cloudflare_zone_id: Zone.DNS edit
terraform init
terraform apply -var deploy_app=false
terraform output server               # address, fetch_kubeconfig, open_tunnel
```

Run the `fetch_kubeconfig` command, keep the `open_tunnel` command running in a second terminal, and then:

```bash
terraform apply
```

The Kubernetes API is not reachable from the internet, so the tunnel is also needed for every later change.
The server is protected against deletion; `delete_protection` in the module turns that off.

## telemetry.mehdify.com

1. Set `host = "telemetry.mehdify.com"` in `terraform.tfvars`.
2. Point the name at the server. With `create_server` and `cloudflare_zone_id`, Terraform creates the records.
   Otherwise add an `A` record (and `AAAA`, if the server has IPv6) by hand.
3. Leave the record unproxied until the certificate has been issued: `kubectl -n telemetry get certificate`.

## Upgrade, roll back

Set `image_tag` to the new release and run `terraform apply`, or run the `helm upgrade` command again. New api
and writer pods run the migrations before they start. When one fails, the old pods keep running.

```bash
helm -n telemetry history telemetry
helm -n telemetry rollback telemetry <revision> --wait
```

A rollback changes the services, not the schema, because migrations are only ever added. After a rollback, set
`image_tag` back as well, or the next `terraform apply` repeats the upgrade.

The k3s version is only read at the first boot. To upgrade a running server, run the install script on it with
the new `INSTALL_K3S_VERSION`, after a backup.

## Back up, restore

Two things cannot be recreated: the database and the generated passwords. Kafka holds seven days of readings
that are already in the database.

```bash
kubectl -n telemetry get secret telemetry-secrets -o yaml > telemetry-secrets.yaml   # keep it encrypted
kubectl -n telemetry exec telemetry-timescaledb-0 -- \
  pg_dump -U telemetry -Fc telemetry > "telemetry-$(date +%F).dump"
```

To restore, stop the services that use the database, load the dump between the two calls that TimescaleDB asks
for, and start them again:

```bash
kubectl -n telemetry scale deployment telemetry-writer telemetry-api --replicas=0
db() { kubectl -n telemetry exec -i telemetry-timescaledb-0 -- "$@"; }
db dropdb -U telemetry --force telemetry
db createdb -U telemetry telemetry
db psql -U telemetry -c 'CREATE EXTENSION IF NOT EXISTS timescaledb' -c 'SELECT timescaledb_pre_restore()'
db pg_restore -U telemetry -d telemetry --no-owner < telemetry-2026-01-31.dump
db psql -U telemetry -c 'SELECT timescaledb_post_restore()'
kubectl -n telemetry scale deployment telemetry-writer telemetry-api --replicas=1
```

`helm uninstall` keeps the volumes and the secret. Delete them by hand when the data may go.

## Scaling

- **writer** and **anomaly**: up to 6 replicas, one per partition of the readings topic. `writer.autoscaling`
  adds replicas by CPU.
- **ingest**: every replica adds `mqttConnections` connections. Scaling up is safe at any time. When a replica
  is removed, the broker keeps its sessions for 24 hours and goes on giving them a share of the messages,
  which are lost if the replica does not come back in that time. So pause the devices, scale down, and end the
  old sessions by connecting once with a clean one:

  ```bash
  # The values of mqtt-username and mqtt-password in the secret telemetry-secrets
  read -r MQTT_USERNAME && read -rs MQTT_PASSWORD
  # From 2 replicas to 1, with 16 connections each: the sessions of telemetry-ingest-1
  kubectl -n telemetry exec telemetry-mosquitto-0 -- sh -c 'for i in $(seq 0 15); do
    mosquitto_sub -i "telemetry-ingest-1-$i" -u "$0" -P "$1" -t none -E; done' "$MQTT_USERNAME" "$MQTT_PASSWORD"
  ```

- **Brokers and database**: the bundled ones run as a single replica each. For more, set `kafka.enabled`,
  `mosquitto.enabled` or `timescaledb.enabled` to false and give the address of another service.

## Monitoring

Grafana and Prometheus are only reachable from inside the cluster:

```bash
kubectl -n telemetry port-forward svc/telemetry-grafana 3000
kubectl -n telemetry port-forward svc/telemetry-prometheus 9090
```

The alert rules are evaluated and shown in Prometheus. To be notified, connect an Alertmanager.

## Remote state

`environments/production` keeps its state in a local file until you configure a backend. Use one that is
shared, versioned and locked before a second person or machine works with it. For an S3 compatible bucket,
such as Hetzner Object Storage, add `backend.tf`:

```hcl
terraform {
  backend "s3" {
    bucket       = "my-terraform-state"
    key          = "telemetry/production.tfstate"
    region       = "nbg1"
    endpoints    = { s3 = "https://nbg1.your-objectstorage.com" }
    use_lockfile = true

    skip_credentials_validation = true
    skip_region_validation      = true
    skip_requesting_account_id  = true
    skip_metadata_api_check     = true
    skip_s3_checksum            = true
  }
}
```

Pass the keys as `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`, then run `terraform init -migrate-state`.
Commit the `.terraform.lock.hcl` that `terraform init` writes.
