variable "aws_region" {
  description = "AWS region for the production-style deployment skeleton."
  type        = string
  default     = "ap-southeast-1"
}

variable "project_name" {
  description = "Name prefix for all infrastructure resources."
  type        = string
  default     = "simple-order"
}

variable "environment" {
  description = "Deployment environment name."
  type        = string
  default     = "prod"
}

variable "container_cpu" {
  description = "Fargate task CPU units per service."
  type        = number
  default     = 256
}

variable "container_memory" {
  description = "Fargate task memory per service in MiB."
  type        = number
  default     = 512
}

variable "desired_count" {
  description = "Default ECS desired task count for each service."
  type        = number
  default     = 2
}

variable "web_origin" {
  description = "Public web origin used by backend CORS."
  type        = string
  default     = "https://example.com"
}

variable "session_cookie_name" {
  description = "HTTP-only auth cookie prefix."
  type        = string
  default     = "seat_reservation_session"
}

variable "access_token_ttl_seconds" {
  description = "Short-lived access token TTL in seconds."
  type        = number
  default     = 900
}

variable "refresh_token_ttl_seconds" {
  description = "Rotating refresh token TTL in seconds. Default is 90 days."
  type        = number
  default     = 7776000
}

variable "access_token_secret" {
  description = "HMAC secret for signed access tokens."
  type        = string
  sensitive   = true
}

variable "hold_window_seconds" {
  description = "Temporary seat hold TTL in seconds."
  type        = number
  default     = 600
}

variable "seat_lock_ttl_ms" {
  description = "Redis seat lock TTL in milliseconds."
  type        = number
  default     = 10000
}

variable "seat_lock_wait_ms" {
  description = "Maximum time to wait for a contested Redis seat lock."
  type        = number
  default     = 2000
}

variable "seat_lock_retry_ms" {
  description = "Retry interval while waiting for a Redis seat lock."
  type        = number
  default     = 50
}

variable "session_secret" {
  description = "Secret material for session-related crypto."
  type        = string
  sensitive   = true
}

variable "internal_service_secret" {
  description = "Shared secret for internal service endpoints."
  type        = string
  sensitive   = true
}

variable "payment_signature_secret" {
  description = "HMAC secret for browser mock payment checksums."
  type        = string
  sensitive   = true
}

variable "payment_webhook_secret" {
  description = "HMAC secret for mock provider webhook verification."
  type        = string
  sensitive   = true
}

variable "redis_url" {
  description = "Redis URL for distributed seat locks. Leave empty to disable Redis-backed locks."
  type        = string
  default     = ""
  sensitive   = true
}

variable "db_username" {
  description = "Postgres username."
  type        = string
  default     = "simple_order"
}

variable "db_password" {
  description = "Postgres password."
  type        = string
  sensitive   = true
}

variable "db_instance_class" {
  description = "RDS Postgres instance class."
  type        = string
  default     = "db.t4g.micro"
}

variable "enable_managed_rabbitmq" {
  description = "Create an Amazon MQ RabbitMQ broker. Disable if using an external broker."
  type        = bool
  default     = false
}

variable "rabbitmq_username" {
  description = "RabbitMQ username when managed broker is enabled."
  type        = string
  default     = "simple_order"
}

variable "rabbitmq_password" {
  description = "RabbitMQ password when managed broker is enabled."
  type        = string
  sensitive   = true
  default     = null
}

variable "external_rabbitmq_url" {
  description = "External RabbitMQ URL when enable_managed_rabbitmq is false."
  type        = string
  default     = ""
}

variable "service_images" {
  description = "Optional prebuilt image URIs. Defaults to the ECR repos created by this stack with :latest."
  type = object({
    web     = optional(string)
    auth    = optional(string)
    seat    = optional(string)
    payment = optional(string)
  })
  default = {}
}
