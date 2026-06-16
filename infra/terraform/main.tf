data "aws_availability_zones" "available" {
  state = "available"
}

locals {
  name = "${var.project_name}-${var.environment}"
  azs  = slice(data.aws_availability_zones.available.names, 0, 2)

  services = {
    web = {
      port          = 3000
      health_path   = "/"
      desired_count = var.desired_count
    }
    auth = {
      port          = 4001
      health_path   = "/health/ready"
      desired_count = var.desired_count
    }
    seat = {
      port          = 4002
      health_path   = "/health/ready"
      desired_count = var.desired_count
    }
    payment = {
      port          = 4003
      health_path   = "/health/ready"
      desired_count = var.desired_count
    }
  }

  service_urls = {
    auth    = "http://${aws_service_discovery_service.service["auth"].name}.${aws_service_discovery_private_dns_namespace.this.name}:4001"
    seat    = "http://${aws_service_discovery_service.service["seat"].name}.${aws_service_discovery_private_dns_namespace.this.name}:4002"
    payment = "http://${aws_service_discovery_service.service["payment"].name}.${aws_service_discovery_private_dns_namespace.this.name}:4003"
  }

  rabbitmq_url = var.enable_managed_rabbitmq ? replace(aws_mq_broker.rabbitmq[0].instances[0].endpoints[0], "amqps://", "amqps://${var.rabbitmq_username}:${var.rabbitmq_password}@") : var.external_rabbitmq_url
}

resource "aws_vpc" "this" {
  cidr_block           = "10.40.0.0/16"
  enable_dns_hostnames = true
  enable_dns_support   = true

  tags = {
    Name = "${local.name}-vpc"
  }
}

resource "aws_internet_gateway" "this" {
  vpc_id = aws_vpc.this.id

  tags = {
    Name = "${local.name}-igw"
  }
}

resource "aws_subnet" "public" {
  for_each = toset(local.azs)

  vpc_id                  = aws_vpc.this.id
  availability_zone       = each.value
  cidr_block              = cidrsubnet(aws_vpc.this.cidr_block, 8, index(local.azs, each.value))
  map_public_ip_on_launch = true

  tags = {
    Name = "${local.name}-public-${each.value}"
  }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.this.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.this.id
  }

  tags = {
    Name = "${local.name}-public"
  }
}

resource "aws_route_table_association" "public" {
  for_each = aws_subnet.public

  subnet_id      = each.value.id
  route_table_id = aws_route_table.public.id
}

resource "aws_security_group" "alb" {
  name        = "${local.name}-alb"
  description = "Public ALB ingress"
  vpc_id      = aws_vpc.this.id

  ingress {
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_security_group" "service" {
  name        = "${local.name}-service"
  description = "ECS service traffic"
  vpc_id      = aws_vpc.this.id

  dynamic "ingress" {
    for_each = local.services
    content {
      from_port       = ingress.value.port
      to_port         = ingress.value.port
      protocol        = "tcp"
      security_groups = [aws_security_group.alb.id]
    }
  }

  ingress {
    from_port = 0
    to_port   = 65535
    protocol  = "tcp"
    self      = true
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_security_group" "database" {
  name        = "${local.name}-database"
  description = "RDS access from ECS services"
  vpc_id      = aws_vpc.this.id

  ingress {
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.service.id]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_ecr_repository" "service" {
  for_each = local.services

  name                 = "${local.name}-${each.key}"
  image_tag_mutability = "MUTABLE"

  image_scanning_configuration {
    scan_on_push = true
  }
}

resource "aws_ecs_cluster" "this" {
  name = local.name
}

resource "aws_cloudwatch_log_group" "service" {
  for_each = local.services

  name              = "/ecs/${local.name}/${each.key}"
  retention_in_days = 30
}

resource "aws_iam_role" "task_execution" {
  name = "${local.name}-task-execution"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action = "sts:AssumeRole"
      Effect = "Allow"
      Principal = {
        Service = "ecs-tasks.amazonaws.com"
      }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "task_execution" {
  role       = aws_iam_role.task_execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role_policy" "read_secrets" {
  name = "${local.name}-read-secrets"
  role = aws_iam_role.task_execution.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = [
        "secretsmanager:GetSecretValue"
      ]
      Resource = aws_secretsmanager_secret.app.arn
    }]
  })
}

resource "aws_iam_role" "task" {
  name = "${local.name}-task"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action = "sts:AssumeRole"
      Effect = "Allow"
      Principal = {
        Service = "ecs-tasks.amazonaws.com"
      }
    }]
  })
}

resource "aws_db_subnet_group" "this" {
  name       = local.name
  subnet_ids = values(aws_subnet.public)[*].id
}

resource "aws_db_instance" "postgres" {
  identifier             = local.name
  engine                 = "postgres"
  engine_version         = "16"
  instance_class         = var.db_instance_class
  allocated_storage      = 20
  db_name                = "simple_order"
  username               = var.db_username
  password               = var.db_password
  db_subnet_group_name   = aws_db_subnet_group.this.name
  vpc_security_group_ids = [aws_security_group.database.id]
  publicly_accessible    = false
  skip_final_snapshot    = true
  deletion_protection    = false
}

resource "aws_security_group" "mq" {
  count = var.enable_managed_rabbitmq ? 1 : 0

  name        = "${local.name}-mq"
  description = "RabbitMQ access from ECS services"
  vpc_id      = aws_vpc.this.id

  ingress {
    from_port       = 5671
    to_port         = 5671
    protocol        = "tcp"
    security_groups = [aws_security_group.service.id]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_mq_broker" "rabbitmq" {
  count = var.enable_managed_rabbitmq ? 1 : 0

  broker_name        = "${local.name}-rabbitmq"
  engine_type        = "RabbitMQ"
  engine_version     = "3.13"
  host_instance_type = "mq.t3.micro"
  subnet_ids         = [values(aws_subnet.public)[0].id]
  security_groups    = [aws_security_group.mq[0].id]
  deployment_mode    = "SINGLE_INSTANCE"
  publicly_accessible = false

  user {
    username = var.rabbitmq_username
    password = var.rabbitmq_password
  }
}

resource "aws_secretsmanager_secret" "app" {
  name = "${local.name}/app"
}

resource "aws_secretsmanager_secret_version" "app" {
  secret_id = aws_secretsmanager_secret.app.id
  secret_string = jsonencode({
    DATABASE_URL             = "postgresql://${var.db_username}:${var.db_password}@${aws_db_instance.postgres.address}:5432/simple_order"
    ACCESS_TOKEN_SECRET      = var.access_token_secret
    SESSION_SECRET           = var.session_secret
    INTERNAL_SERVICE_SECRET  = var.internal_service_secret
    PAYMENT_SIGNATURE_SECRET = var.payment_signature_secret
    PAYMENT_WEBHOOK_SECRET   = var.payment_webhook_secret
    RABBITMQ_URL             = local.rabbitmq_url
    REDIS_URL                = var.redis_url
  })
}

resource "aws_service_discovery_private_dns_namespace" "this" {
  name = "${local.name}.local"
  vpc  = aws_vpc.this.id
}

resource "aws_service_discovery_service" "service" {
  for_each = local.services

  name = each.key

  dns_config {
    namespace_id = aws_service_discovery_private_dns_namespace.this.id

    dns_records {
      ttl  = 10
      type = "A"
    }

    routing_policy = "MULTIVALUE"
  }

  health_check_custom_config {
    failure_threshold = 1
  }
}

resource "aws_lb" "this" {
  name               = local.name
  load_balancer_type = "application"
  security_groups    = [aws_security_group.alb.id]
  subnets            = values(aws_subnet.public)[*].id
}

resource "aws_lb_target_group" "service" {
  for_each = local.services

  name        = "${local.name}-${each.key}"
  port        = each.value.port
  protocol    = "HTTP"
  target_type = "ip"
  vpc_id      = aws_vpc.this.id

  health_check {
    enabled = true
    path    = each.value.health_path
    matcher = "200-399"
  }
}

resource "aws_lb_listener" "http" {
  load_balancer_arn = aws_lb.this.arn
  port              = 80
  protocol          = "HTTP"

  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.service["web"].arn
  }
}

resource "aws_lb_listener_rule" "api" {
  for_each = {
    auth    = { priority = 10, paths = ["/auth/*", "/health/auth"] }
    seat    = { priority = 20, paths = ["/seats", "/reservations", "/reservations/*"] }
    payment = { priority = 30, paths = ["/payments", "/payments/*"] }
  }

  listener_arn = aws_lb_listener.http.arn
  priority     = each.value.priority

  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.service[each.key].arn
  }

  condition {
    path_pattern {
      values = each.value.paths
    }
  }
}

resource "aws_ecs_task_definition" "service" {
  for_each = local.services

  family                   = "${local.name}-${each.key}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.container_cpu
  memory                   = var.container_memory
  execution_role_arn       = aws_iam_role.task_execution.arn
  task_role_arn            = aws_iam_role.task.arn

  container_definitions = jsonencode([
    {
      name      = each.key
      image     = coalesce(try(var.service_images[each.key], null), "${aws_ecr_repository.service[each.key].repository_url}:latest")
      essential = true
      portMappings = [{
        containerPort = each.value.port
        protocol      = "tcp"
      }]
      environment = [
        { name = "NODE_ENV", value = "production" },
        { name = "WEB_ORIGIN", value = var.web_origin },
        { name = "SESSION_COOKIE_NAME", value = var.session_cookie_name },
        { name = "ACCESS_TOKEN_TTL_SECONDS", value = tostring(var.access_token_ttl_seconds) },
        { name = "REFRESH_TOKEN_TTL_SECONDS", value = tostring(var.refresh_token_ttl_seconds) },
        { name = "HOLD_WINDOW_SECONDS", value = tostring(var.hold_window_seconds) },
        { name = "SEAT_LOCK_TTL_MS", value = tostring(var.seat_lock_ttl_ms) },
        { name = "SEAT_LOCK_WAIT_MS", value = tostring(var.seat_lock_wait_ms) },
        { name = "SEAT_LOCK_RETRY_MS", value = tostring(var.seat_lock_retry_ms) },
        { name = "AUTH_SERVICE_URL", value = local.service_urls.auth },
        { name = "SEAT_SERVICE_URL", value = local.service_urls.seat },
        { name = "PAYMENT_SERVICE_URL", value = local.service_urls.payment },
        { name = "NEXT_PUBLIC_AUTH_SERVICE_URL", value = "http://${aws_lb.this.dns_name}" },
        { name = "NEXT_PUBLIC_SEAT_SERVICE_URL", value = "http://${aws_lb.this.dns_name}" },
        { name = "NEXT_PUBLIC_PAYMENT_SERVICE_URL", value = "http://${aws_lb.this.dns_name}" }
      ]
      secrets = [
        { name = "DATABASE_URL", valueFrom = "${aws_secretsmanager_secret.app.arn}:DATABASE_URL::" },
        { name = "ACCESS_TOKEN_SECRET", valueFrom = "${aws_secretsmanager_secret.app.arn}:ACCESS_TOKEN_SECRET::" },
        { name = "SESSION_SECRET", valueFrom = "${aws_secretsmanager_secret.app.arn}:SESSION_SECRET::" },
        { name = "INTERNAL_SERVICE_SECRET", valueFrom = "${aws_secretsmanager_secret.app.arn}:INTERNAL_SERVICE_SECRET::" },
        { name = "PAYMENT_SIGNATURE_SECRET", valueFrom = "${aws_secretsmanager_secret.app.arn}:PAYMENT_SIGNATURE_SECRET::" },
        { name = "PAYMENT_WEBHOOK_SECRET", valueFrom = "${aws_secretsmanager_secret.app.arn}:PAYMENT_WEBHOOK_SECRET::" },
        { name = "RABBITMQ_URL", valueFrom = "${aws_secretsmanager_secret.app.arn}:RABBITMQ_URL::" },
        { name = "REDIS_URL", valueFrom = "${aws_secretsmanager_secret.app.arn}:REDIS_URL::" }
      ]
      logConfiguration = {
        logDriver = "awslogs"
        options = {
          awslogs-group         = aws_cloudwatch_log_group.service[each.key].name
          awslogs-region        = var.aws_region
          awslogs-stream-prefix = each.key
        }
      }
    }
  ])
}

resource "aws_ecs_service" "service" {
  for_each = local.services

  name            = each.key
  cluster         = aws_ecs_cluster.this.id
  task_definition = aws_ecs_task_definition.service[each.key].arn
  desired_count   = each.value.desired_count
  launch_type     = "FARGATE"

  network_configuration {
    subnets          = values(aws_subnet.public)[*].id
    security_groups  = [aws_security_group.service.id]
    assign_public_ip = true
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.service[each.key].arn
    container_name   = each.key
    container_port   = each.value.port
  }

  service_registries {
    registry_arn = aws_service_discovery_service.service[each.key].arn
  }

  depends_on = [
    aws_lb_listener.http,
    aws_secretsmanager_secret_version.app
  ]
}
