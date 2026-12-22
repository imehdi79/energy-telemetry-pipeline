{{- define "telemetry.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 40 | trimSuffix "-" -}}
{{- else -}}
{{- $name := default .Chart.Name .Values.nameOverride -}}
{{- if contains $name .Release.Name -}}
{{- .Release.Name | trunc 40 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name $name | trunc 40 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{/* The next four take (dict "root" $ "component" "writer"). */}}
{{- define "telemetry.name" -}}
{{ include "telemetry.fullname" .root }}-{{ .component }}
{{- end -}}

{{- define "telemetry.selector" -}}
app.kubernetes.io/name: {{ default .root.Chart.Name .root.Values.nameOverride }}
app.kubernetes.io/instance: {{ .root.Release.Name }}
app.kubernetes.io/component: {{ .component }}
{{- end -}}

{{- define "telemetry.labels" -}}
helm.sh/chart: {{ .root.Chart.Name }}-{{ .root.Chart.Version | replace "+" "_" }}
app.kubernetes.io/version: {{ .root.Chart.AppVersion | quote }}
app.kubernetes.io/part-of: energy-telemetry-pipeline
app.kubernetes.io/managed-by: {{ .root.Release.Service }}
{{ include "telemetry.selector" . }}
{{- end -}}

{{- define "telemetry.metadata" -}}
name: {{ include "telemetry.name" . }}
labels:
  {{- include "telemetry.labels" . | nindent 2 }}
{{- end -}}

{{/* Takes (dict "root" $ "repository" "pipeline"). */}}
{{- define "telemetry.image" -}}
{{- $image := .root.Values.image -}}
image: {{ printf "%s/%s:%s" $image.registry (index $image.repositories .repository) (default .root.Chart.AppVersion $image.tag) }}
imagePullPolicy: {{ $image.pullPolicy }}
{{- end -}}

{{- define "telemetry.secretName" -}}
{{- default (printf "%s-secrets" (include "telemetry.fullname" .)) .Values.existingSecret -}}
{{- end -}}

{{- define "telemetry.kafkaBrokers" -}}
{{- if .Values.kafka.enabled -}}
{{ include "telemetry.fullname" . }}-kafka:9092
{{- else -}}
{{ required "Set kafka.externalBrokers when kafka.enabled is false" .Values.kafka.externalBrokers }}
{{- end -}}
{{- end -}}

{{- define "telemetry.mqttUrl" -}}
{{- if .Values.mosquitto.enabled -}}
mqtt://{{ include "telemetry.fullname" . }}-mosquitto:1883
{{- else -}}
{{ required "Set mosquitto.externalUrl when mosquitto.enabled is false" .Values.mosquitto.externalUrl }}
{{- end -}}
{{- end -}}

{{/*
Pod settings shared by every workload. Takes (dict "root" $ "uid" 1000).
Service links are off because Kubernetes would otherwise inject variables such as KAFKA_PORT, and the
Kafka image reads every KAFKA_* variable as a broker setting.
*/}}
{{- define "telemetry.podDefaults" -}}
automountServiceAccountToken: false
enableServiceLinks: false
{{- with .root.Values.image.pullSecrets }}
imagePullSecrets:
  {{- toYaml . | nindent 2 }}
{{- end }}
securityContext:
  runAsNonRoot: true
  runAsUser: {{ .uid }}
  runAsGroup: {{ .uid }}
  fsGroup: {{ .uid }}
  # Large volumes would otherwise get a recursive chown at every start.
  fsGroupChangePolicy: OnRootMismatch
  seccompProfile: { type: RuntimeDefault }
{{- end -}}

{{- define "telemetry.containerSecurity" -}}
securityContext:
  allowPrivilegeEscalation: false
  readOnlyRootFilesystem: true
  capabilities: { drop: [ALL] }
{{- end -}}

{{- define "telemetry.httpProbes" -}}
startupProbe:
  httpGet: { path: /health/live, port: http }
  periodSeconds: 2
  failureThreshold: 60
livenessProbe:
  httpGet: { path: /health/live, port: http }
  periodSeconds: 10
  timeoutSeconds: 3
  failureThreshold: 6
readinessProbe:
  httpGet: { path: /health/ready, port: http }
  periodSeconds: 5
  # The services give their own checks 4 seconds.
  timeoutSeconds: 5
{{- end -}}

{{/* Takes the name of the port. */}}
{{- define "telemetry.tcpProbes" -}}
startupProbe:
  tcpSocket: { port: {{ . }} }
  periodSeconds: 2
  failureThreshold: 90
livenessProbe:
  tcpSocket: { port: {{ . }} }
  periodSeconds: 10
  timeoutSeconds: 3
  failureThreshold: 6
readinessProbe:
  tcpSocket: { port: {{ . }} }
  periodSeconds: 5
  timeoutSeconds: 3
{{- end -}}

{{/* Takes (dict "root" $ "port" 4002). */}}
{{- define "telemetry.commonEnv" -}}
- { name: LOG_LEVEL, value: {{ .root.Values.logLevel | quote }} }
- { name: HTTP_PORT, value: {{ .port | quote }} }
{{- end -}}

{{- define "telemetry.databaseEnv" -}}
- name: DATABASE_URL
  valueFrom:
    secretKeyRef: { name: {{ include "telemetry.secretName" . }}, key: database-url }
{{- end -}}

{{/* An external broker may accept clients without credentials; the bundled one does not. */}}
{{- define "telemetry.mqttEnv" -}}
- { name: MQTT_URL, value: {{ include "telemetry.mqttUrl" . | quote }} }
- name: MQTT_USERNAME
  valueFrom:
    secretKeyRef: { name: {{ include "telemetry.secretName" . }}, key: mqtt-username, optional: {{ not .Values.mosquitto.enabled }} }
- name: MQTT_PASSWORD
  valueFrom:
    secretKeyRef: { name: {{ include "telemetry.secretName" . }}, key: mqtt-password, optional: {{ not .Values.mosquitto.enabled }} }
{{- end -}}

{{/* A volume claim template. Takes the persistence values. */}}
{{- define "telemetry.dataClaim" -}}
- metadata: { name: data }
  spec:
    accessModes: [ReadWriteOnce]
    {{- with .storageClass }}
    storageClassName: {{ . | quote }}
    {{- end }}
    resources: { requests: { storage: {{ .size }} } }
{{- end -}}

{{/*
Creates the tables and topics before the pod starts, for the services that need them at once. An init
container and not a Helm hook: a pre-install hook runs before the bundled database exists, and with --wait a
post-install hook runs after the pods are ready, which they never are without the schema. `migrate` takes a
lock in the database, so several pods may run it together, and does nothing when all is up to date. When a
migration fails, the new pods stay in this step and the old ones keep running.
*/}}
{{- define "telemetry.migrate" -}}
- name: migrate
  {{- include "telemetry.image" (dict "root" . "repository" "pipeline") | nindent 2 }}
  args: [migrate]
  env:
    - { name: LOG_LEVEL, value: {{ .Values.logLevel | quote }} }
    - { name: KAFKA_BROKERS, value: {{ include "telemetry.kafkaBrokers" . | quote }} }
    - { name: KAFKA_REPLICATION_FACTOR, value: {{ .Values.migrate.kafkaReplicationFactor | quote }} }
    {{- include "telemetry.databaseEnv" . | nindent 4 }}
  resources:
    {{- toYaml .Values.migrate.resources | nindent 4 }}
  {{- include "telemetry.containerSecurity" . | nindent 2 }}
{{- end -}}
