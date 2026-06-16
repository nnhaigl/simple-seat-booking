# Architecture Decisions

## 1. Split Frontend And Backend Services

The refactor moves the browser app to `apps/web` and backend APIs to NestJS services under `apps/*-service`. The frontend no longer owns reservation or payment API routes; it calls backend services over HTTP.

Production direction: add an API gateway when routing, auth propagation, and public API policy become large enough to justify a separate edge layer.

## 2. Use Bounded Backend Services

The backend is split into:

- `auth-service`: session cookie lifecycle and user identity.
- `seat-service`: seat availability, holds, reservation ownership, and hold release.
- `payment-service`: mock payment start, checksum-protected terminal transitions, and payment domain events.

This creates independent entry points, ports, Dockerfiles, and health endpoints while preserving the existing reservation/payment correctness rules.

## 3. Use PostgreSQL With Versioned Migrations

The services now use PostgreSQL locally and in the production-shaped deployment path. Docker Compose starts Postgres on local port `55432`, and Prisma applies timestamped migration SQL from `prisma/migrations`.

Critical transitions are protected by serializable transactions, conditional updates, native Prisma/PostgreSQL enums for core status fields, unique constraints, and partial unique indexes for active reservations by seat and active holds by user.

Production direction: move each bounded context to its own Postgres schema/database if team ownership or scale requires it, and mirror local slow-query/lock-wait logging in RDS parameter groups.

## 4. Add RabbitMQ Boundary And Transactional Outbox

`payment-service` publishes `payment.completed` and `payment.failed` domain events to RabbitMQ when `RABBITMQ_URL` is configured. In local mode without RabbitMQ, events are logged to stdout so the flow still runs.

Payment transitions now also write an `OutboxEvent` row in the same transaction as the business state change. If publish succeeds, the outbox row is marked `PUBLISHED`; if the process crashes or RabbitMQ is unavailable after commit, the row remains retryable.

`payment-service` runs an outbox worker that claims due rows with `FOR UPDATE SKIP LOCKED`, retries with exponential backoff, and marks rows `DEAD` after `OUTBOX_MAX_ATTEMPTS`.

Production direction: add alerts and dashboards for failed/dead outbox rows.

## 5. Use Argon2id And Access/Refresh Tokens

Seeded user passwords now use Argon2id. Access tokens are short-lived signed JWTs and refresh tokens are opaque random values stored only as SHA-256 hashes.

The app supports HTTP-only access/refresh cookies for web clients and access/refresh token pairs for mobile/API clients. `/auth/refresh` rotates the refresh token within the same token family. Reusing a revoked refresh token is treated as token theft and revokes the full family, including access-token validation through auth-service.

Production direction: prefer OIDC/OAuth/SSO for real systems so the product does not store passwords directly. If internal auth remains required, add logout-all UX, per-device session management, and durable audit records.

## 6. Keep Payment Mock But Preserve Provider-Style Integrity Controls

The payment flow remains a mock provider, but complete/fail actions require action-specific HMAC-SHA256 checksums bound to payment id, reservation id, provider ref, and idempotency key.

`payment-service` also exposes a mock provider webhook endpoint. Webhooks require HMAC-SHA256 signature verification with timestamp freshness, are deduplicated through a `WebhookEvent` inbox table, and drive the same idempotent payment state machine as the browser demo flow.

Production direction: replace the mock endpoint with the real provider SDK verification, server-controlled amounts/currency, and a webhook retry/dead-letter operations view.

## 7. Fail Fast Under Seat Contention

Seat booking correctness is enforced by DB constraints, conditional updates, and serializable PostgreSQL transactions. `seat-service` uses a keyed in-process mutex by `seatId` to reduce duplicate work inside one process. When `REDIS_URL` is configured, it also takes a Redis-backed per-seat lock with `SET NX PX` so multiple replicas/containers coordinate hot-seat contention. The Redis lock is an optimization and backpressure mechanism; the database remains the source of truth.

Production direction: run Redis as managed infrastructure, tune lock TTL/wait time from observed p95 transaction time, and keep database constraints as the invariant.

## 8. Propagate Request Ids Across Services

Each Nest service accepts or generates `x-request-id`, returns it in responses, and includes it in HTTP logs, audit logs, error bodies, service-to-service auth calls, and domain event logs.

This is intentionally lightweight correlation logging rather than full tracing.

Production direction: add OpenTelemetry trace/span propagation, metrics, dashboards, and log aggregation.

## 9. Support Browser And Mobile/API Clients

The browser flow uses HTTP-only access and refresh cookies. Mobile/API clients can request token pairs by passing `client: "mobile"` to `/auth/login`, send `Authorization: Bearer <accessToken>` to protected APIs, and rotate with `POST /auth/refresh`.

This keeps the assignment runnable without introducing a full identity provider while demonstrating a path for non-browser clients.

Production direction: put an API gateway or BFF in front of the services, version external APIs, and prefer OIDC/OAuth flows for real mobile apps.

## 10. Add Terraform Deployment Skeleton

Local review still uses Docker Compose for speed, but `infra/terraform` now documents a production-shaped AWS deployment: ECS Fargate services, ECR repositories, ALB routing, RDS Postgres, Secrets Manager, CloudWatch logs, Cloud Map service discovery, and optional Amazon MQ RabbitMQ.

This is a skeleton rather than a turnkey production deployment. It captures resource boundaries and operational intent without forcing reviewers to provision cloud infrastructure.

Production direction: add CI image publishing, managed database migration jobs, private subnets/VPC endpoints, TLS/ACM, WAF, autoscaling, alarms, and backups.

## 11. Remove Legacy Monolith Files

After the NestJS/Next.js microservice split, the old Next API helpers under `lib/server/*` no longer represented active runtime code. They were removed so reviewer scans only see the current service implementation.

The remaining `lib/server/db.ts` file is intentionally kept as the shared Prisma singleton until the services move to separate database modules or service-owned databases.
