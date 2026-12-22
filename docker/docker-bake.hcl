# The four images, for CI and for releases. Local use: docker compose up -d --build
#
#   docker buildx bake -f docker/docker-bake.hcl --load

variable "REGISTRY" { default = "docker.io/library" }
variable "TAG" { default = "ci" }
variable "REVISION" { default = "" }
# Set to 1 inside GitHub Actions to keep the layers in its cache.
variable "GHA_CACHE" { default = "" }

group "default" {
  targets = ["pipeline", "simulator", "dashboard", "anomaly"]
}

target "image" {
  name       = component
  matrix     = { component = ["pipeline", "simulator", "dashboard", "anomaly"] }
  context    = "."
  dockerfile = "docker/${component}.Dockerfile"
  tags       = ["${REGISTRY}/energy-telemetry-${component}:${TAG}"]
  labels = {
    "org.opencontainers.image.version"  = TAG
    "org.opencontainers.image.revision" = REVISION
  }
  cache-from = GHA_CACHE == "" ? [] : ["type=gha,scope=${component}-${BAKE_LOCAL_PLATFORM}"]
  cache-to   = GHA_CACHE == "" ? [] : ["type=gha,scope=${component}-${BAKE_LOCAL_PLATFORM},mode=max"]
}
