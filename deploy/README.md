# Deployment

| Path                     | What it is                                                                       |
| ------------------------ | -------------------------------------------------------------------------------- |
| `helm/telemetry`         | The chart: all services, and optionally the brokers, the database and monitoring |
| `helm/telemetry/files`   | Alert rules and Grafana dashboard, also used by `docker-compose.yml`             |
| `observability`          | Prometheus and Grafana config for Docker Compose, tests of the alert rules       |
| `scripts`                | `backup.sh` and `restore.sh` for the bundled database                            |
| `terraform/modules`      | `k3s-server` (Hetzner, k3s, DNS) and `telemetry` (the Helm release)              |
| `terraform/environments` | `ci` (a cluster that exists) and `production` (one server)                       |

**What is proven, and what is not.** On every push, GitHub Actions installs the chart with Terraform into a
k3d cluster, upgrades it, checks that readings arrive and that the ingress refuses requests without the
password, and restores a backup. HTTPS and the certificate are not part of that. The server module is only tested with mocked
providers. CI never applies `environments/production`, and nothing here claims that a production deployment
is running.

The images have to be in the registry first: pushing a tag such as `v1.1.0` runs the release workflow. New
packages on ghcr.io are private, so make the four images public once, or set `image.pullSecrets`.

## To a server that already runs k3s

You need about 2 GB of free memory, 25 GB of disk, a DNS record for the host name that points at the server,
and cert-manager with a `ClusterIssuer`. The ingress uses the Traefik that comes with k3s.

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
  --set image.tag=1.1.0 \
  --set ingress.enabled=true,ingress.host=telemetry.example.com \
  --set ingress.tls.enabled=true,ingress.tls.clusterIssuer=letsencrypt \
  --set networkPolicy.enabled=true
helm test telemetry --namespace telemetry
```

### Login

**The API has no login of its own. Never publish it without something in front that asks for one.** With an
ingress, the chart therefore adds basic authentication in Traefik for the page, the API and the live stream,
and redirects HTTP to HTTPS when TLS is on. The user is `telemetry`; the password is generated at the first
install and stays the same on upgrades:

```bash
kubectl -n telemetry get secret telemetry-basic-auth -o jsonpath='{.data.password}' | base64 -d
```

For your own users, create a secret with `htpasswd` lines and name it in `ingress.basicAuth.existingSecret` (or
`basic_auth_secret` in Terraform):

```bash
htpasswd -nB alice > users
kubectl -n telemetry create secret generic dashboard-users --from-file=users
```

This is one shared door, not user management: everyone with a login sees all sites. For more, put an identity
provider in front, for example with Traefik's `forwardAuth`. The chart refuses to install basic authentication
for an ingress class other than Traefik, because the setting would have no effect there.

### Another reverse proxy owns ports 80 and 443

For example a Traefik in Docker on the same server. Install k3s with `--disable traefik --disable servicelb`, so
that it leaves these ports alone, and publish the dashboard on a port of the node instead of an ingress:

```bash
  --set ingress.enabled=false --set dashboard.service.type=NodePort,dashboard.service.nodePort=30080
```

Then route the host name in that proxy to `http://<address of the server>:30080` and let it handle TLS **and the
login**, because the login above belongs to the ingress and does not cover this port. For Traefik in Docker:

```yaml
labels:
  # htpasswd -nB telemetry, with every $ written as $$
  traefik.http.middlewares.telemetry-auth.basicauth.users: telemetry:$$2y$$05$$...
  traefik.http.routers.telemetry.middlewares: telemetry-auth
```

The port listens on every address of the server and has no login, so close 30080 in the firewall for everyone
but the proxy.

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
export KUBECONFIG=$PWD/kubeconfig
# k3s installs Traefik in the background, and the chart needs its Middleware type
kubectl wait --for=create crd/middlewares.traefik.io --timeout=5m
terraform apply
```

The Kubernetes API is not reachable from the internet, so the tunnel is also needed for every later change.
The server is protected against deletion; `delete_protection` in the module turns that off.

## telemetry.mehdify.com

1. Set `host = "telemetry.mehdify.com"` in `terraform.tfvars`.
2. Point the name at the server. With `create_server` and `cloudflare_zone_id`, Terraform creates the records.
   Otherwise add an `A` record (and `AAAA`, if the server has IPv6) by hand.
3. Read the password with `terraform output -raw show_password | sh`.
4. Leave the record unproxied until the certificate has been issued: `kubectl -n telemetry get certificate`.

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

Two things cannot be recreated: the database and the generated passwords. Kafka also keeps the readings, but only
for seven days.

```bash
kubectl -n telemetry get secret telemetry-secrets telemetry-basic-auth -o yaml > secrets.yaml   # keep it encrypted
deploy/scripts/backup.sh /var/backups      # writes /var/backups/telemetry-<start time in UTC>.dump
```

To restore, on a machine with GNU `date`:

```bash
deploy/scripts/restore.sh /var/backups/telemetry-2026-01-31T020000Z.dump
```

The script stops the writer and the api, replaces the database, and then sets the consumer group `writer` back
to one hour before the dump. The writer reads everything again that Kafka has kept since then. Rows that exist
already are skipped, so nothing is doubled, and nothing is missing **if the dump is less than seven days old**.
With an older one, the time between the dump and the oldest record in Kafka stays empty. So make a backup at
least once a day, for example with cron, and copy it to another machine.

The step that is easy to forget by hand is the consumer group. Without it the writer continues where it
stopped, and everything between the dump and the restore is lost to the database. With no writer running:

```bash
kubectl -n telemetry exec telemetry-kafka-0 -- env KAFKA_HEAP_OPTS=-Xmx64m \
  /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 --group writer \
  --topic telemetry.readings.v1 --topic telemetry.anomalies.v1 \
  --reset-offsets --to-datetime 2026-01-31T01:00:00.000 --execute
```

`helm uninstall` keeps the volumes and the secret. Delete them by hand when the data may go.

## Scaling

- **writer** and **anomaly**: up to 6 replicas, one per partition of the readings topic. `writer.autoscaling`
  adds replicas by CPU.
- **ingest**: every replica adds `mqttConnections` connections. Changing the number also changes the limits of
  the bundled broker, so it restarts once; devices connect again and nothing is lost. When a replica is
  removed, the broker keeps its sessions for 24 hours and goes on giving them a share of the messages, which
  are lost if the replica does not come back in that time. So pause the devices, wait until
  `sum(rate(ingest_messages_total[1m]))` is zero, scale down, and end the old sessions by connecting once with a
  clean one:

  ```bash
  # After going from 2 replicas to 1: the sessions of the pod telemetry-ingest-1
  removed=telemetry-ingest-1
  connections=$(kubectl -n telemetry get statefulset telemetry-ingest \
    -o jsonpath='{.spec.template.spec.containers[0].env[?(@.name=="MQTT_CONNECTIONS")].value}')
  secret() { kubectl -n telemetry get secret telemetry-secrets -o jsonpath="{.data.$1}" | base64 -d; }
  kubectl -n telemetry exec telemetry-mosquitto-0 -c mosquitto -- sh -c '
    i=0
    while [ "$i" -lt "$2" ]; do
      mosquitto_sub -i "$1-$i" -u "$3" -P "$4" -t none -E
      i=$((i + 1))
    done' sh "$removed" "$connections" "$(secret mqtt-username)" "$(secret mqtt-password)"
  ```

  If you change `mqttConnections` from 64 to a lower number, the same is true for the sessions above it.

- **Brokers and database**: the bundled ones run as a single replica each. For more, set `kafka.enabled`,
  `mosquitto.enabled` or `timescaledb.enabled` to false and give the address of another service.

## Buffer

While `ingest` is away, for example during an upgrade, the MQTT broker keeps the messages. Kafka does the same for
seven days when the writer or the database is away.

| Setting in `mosquitto`    | Default | Meaning                                        |
| ------------------------- | ------: | ---------------------------------------------- |
| `maxQueuedMessages`       | 300,000 | Messages over all sessions of `ingest`         |
| `maxQueuedBytes`          |   80 MB | Payload over all sessions of `ingest`          |
| `resources.limits.memory` | 256 MiB | 180 MB measured with 300,000 messages of 200 B |

Whichever limit is reached first ends the buffer. In time, for payloads of up to about 270 bytes:

| Messages per second | Buffer     |
| ------------------: | ---------- |
|                  11 | 7.5 hours  |
|                 100 | 50 minutes |
|               1,000 | 5 minutes  |

11 per second is the simulated fleet. **When the buffer is full, the broker drops new messages, and it still
acknowledges them to the device.** Its log then says `Outgoing messages are being dropped for client ...`. For a
longer buffer raise both limits and the memory limit together: a message costs its payload plus about 370 bytes,
so plan `maxQueuedMessages * 370 + maxQueuedBytes + 60 MB`. Docker Compose has the same limits in
`docker/mosquitto/mosquitto.conf`, there for each of the 64 connections.

The broker writes its queue to disk every 5 seconds and when it is stopped normally. **If it is killed, or its
machine crashes, it loses the messages it has acknowledged since the last write and not yet passed on: those of
the last 6 seconds or so.** Everything older is delivered after the restart, some of it twice, which the database
filters out.

Packets above 260,000 bytes are refused: the broker closes the connection without an acknowledgement (MQTT 5
gives the reason `Packet too large`). A device that sends such a packet again and again keeps losing its
connection, so it has to split the message or discard it.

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
