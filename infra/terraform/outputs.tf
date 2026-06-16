output "alb_dns_name" {
  description = "Public ALB DNS name."
  value       = aws_lb.this.dns_name
}

output "ecr_repositories" {
  description = "ECR repositories created for service images."
  value = {
    for name, repo in aws_ecr_repository.service : name => repo.repository_url
  }
}

output "ecs_cluster_name" {
  description = "ECS cluster name."
  value       = aws_ecs_cluster.this.name
}

output "database_endpoint" {
  description = "RDS Postgres endpoint."
  value       = aws_db_instance.postgres.address
}

output "secret_arn" {
  description = "Secrets Manager app secret ARN."
  value       = aws_secretsmanager_secret.app.arn
}

output "service_discovery_namespace" {
  description = "Cloud Map namespace used by backend services."
  value       = aws_service_discovery_private_dns_namespace.this.name
}
