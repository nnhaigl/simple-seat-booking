# Terraform Deployment Skeleton

This directory contains a production-oriented AWS Terraform skeleton for the
microservice version of the assignment.

It is intentionally separate from the local Docker Compose setup. Reviewers can
run the project locally without Terraform; this folder documents how the system
would be deployed with managed infrastructure.

## Resources

- VPC with two public subnets.
- Application Load Balancer.
- ECS Fargate cluster.
- ECS services for:
  - `web`
  - `auth`
  - `seat`
  - `payment`
- ECR repository per service image.
- CloudWatch log group per service.
- RDS Postgres.
- Secrets Manager app secret.
- Cloud Map service discovery for internal service URLs.
- Optional Amazon MQ RabbitMQ broker.

## Usage

```bash
cd infra/terraform
cp terraform.tfvars.example terraform.tfvars
terraform init
terraform plan
```

Only run `terraform apply` against an AWS account you control. This template
creates billable resources.

## Image Flow

Terraform creates ECR repositories. A real CI pipeline should:

1. Build each Docker image.
2. Push to the matching ECR repository.
3. Pass the image URIs through `service_images`.
4. Apply/update ECS task definitions.

## Notes And Trade-Offs

- The local app and Terraform deployment both use PostgreSQL. Terraform uses
  RDS Postgres for horizontally scaled services.
- The ALB currently routes HTTP. Production should add ACM TLS certificates,
  HTTPS listeners, WAF/rate limits, and domain records.
- Tasks are placed in public subnets with public IPs to keep the skeleton small.
  A hardened deployment should move tasks to private subnets and add NAT or VPC
  endpoints for ECR/CloudWatch/Secrets Manager.
- `enable_managed_rabbitmq` defaults to `false` to avoid surprising broker
  cost. Set it to `true` or provide `external_rabbitmq_url`.
- A real setup should add autoscaling policies, alarms, backup policies, and
  managed migration jobs.
