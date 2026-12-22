variable "release_name" {
  description = "Name of the Helm release."
  type        = string
  default     = "telemetry"
}

variable "namespace" {
  description = "Namespace of the release. It is created when it does not exist."
  type        = string
  default     = "telemetry"
}

variable "values" {
  description = "Values for the chart as YAML documents. Later ones win."
  type        = list(string)
  default     = []
}

variable "timeout_seconds" {
  description = "How long to wait until every pod is ready. The first install pulls all the images."
  type        = number
  default     = 900
}
