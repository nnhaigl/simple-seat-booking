# Simple Seat Reservation

Microservice refactor of the 3-seat reservation assignment.

## Stack

- Frontend: Next.js App Router in `apps/web`
- Backend: NestJS services
  - `apps/auth-service` on port `4001`
  - `apps/seat-service` on port `4002`
  - `apps/payment-service` on port `4003`
- Persistence: Prisma + PostgreSQL with versioned migrations
- Broker boundary: RabbitMQ topic exchange when `RABBITMQ_URL` is configured
- Security: HTTP-only auth cookies, Argon2id password hashes, short-lived signed access tokens, rotating opaque refresh tokens, signed mock payment actions, signed mock webhooks

## Project Layout

```text
apps/
  web/                  Next.js frontend only
  auth-service/         NestJS auth/session service
  seat-service/         NestJS seat + reservation service
  payment-service/      NestJS mock payment service
packages/
  backend-core/         Shared Nest/backend utilities
  shared/               Shared status/types
prisma/                 PostgreSQL Prisma schema, migrations, and seed
infra/                  Docker Compose, Dockerfiles, and Terraform skeleton
scripts/                Microservice smoke/performance scripts
docs/                   Requirements and architecture notes
images/                 Payment sequence diagram
```

Each NestJS service follows the same module layout:

- `src/app.module.ts` is the composition root and imports feature modules.
- `src/module/<domain>/<domain>.module.ts` owns feature providers.
- Feature modules group code under folders such as `controllers`, `services`,
  `repositories`, `presenters`, `clients`, `locks`, `workers`, and `webhooks`.
- `src/module/health` and `src/module/metrics` keep operational endpoints
  separate from domain code.

## Service Responsibilities

- Auth service owns login, logout, session cookies, and `/auth/me`.
- Seat service owns `/seats`, `/reservations`, reservation ownership checks, hold expiry, and logout hold release.
- Payment service owns `/payments`, `/payments/:id/complete`, `/payments/:id/fail`, `/payments/webhooks/mock`, checksum validation, webhook inbox deduplication, outbox rows, idempotent terminal transitions, and payment domain event publishing.
- Web app calls backend services over HTTP; it no longer contains backend route handlers.

## Local Setup

Prerequisites:

- Node.js 20+
- npm
- Docker Desktop or another Docker engine for local Postgres/RabbitMQ

Install and initialize:

```bash
npm install
cp .env.example .env
npm run infra:up
npm run db:reset
```

Run all services locally:

```bash
npm run dev:all
```

Open:

- Web: `http://localhost:3000`
- Auth health: `http://localhost:4001/health/ready`
- Seat health: `http://localhost:4002/health/ready`
- Payment health: `http://localhost:4003/health/ready`

Seeded users:

- `alice@example.com` / `password123`
- `bob@example.com` / `password123`

## Environment

Start from `.env.example`.

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL URL. Local default uses `simple_order` on `localhost:55432` with explicit Prisma pool settings. |
| `WEB_ORIGIN` | CORS origin for the Next.js frontend. |
| `SESSION_COOKIE_NAME` | HTTP-only auth cookie prefix. Defaults to `seat_reservation_session`, producing `_access` and `_refresh` cookies. |
| `ACCESS_TOKEN_TTL_SECONDS` | Short-lived access token TTL. Defaults to `900` (15 minutes). |
| `REFRESH_TOKEN_TTL_SECONDS` | Rotating refresh token TTL. Defaults to `7776000` (90 days). |
| `ACCESS_TOKEN_SECRET` | HMAC secret for signed access tokens. Required in production; falls back to `SESSION_SECRET` only for compatibility. |
| `SESSION_SECRET` | Legacy shared secret fallback for local/dev cryptographic helpers. |
| `PAYMENT_SIGNATURE_SECRET` | HMAC secret for mock payment checksums. |
| `PAYMENT_WEBHOOK_SECRET` | HMAC secret for mock provider webhook signatures. Falls back to payment/session secret locally. |
| `INTERNAL_SERVICE_SECRET` | Secret for service-to-service internal endpoints. |
| `HOLD_WINDOW_SECONDS` | Hold TTL before an unpaid seat can be released. Defaults to 600 seconds. |
| `REDIS_URL` | Optional Redis URL for distributed per-seat lock coordination across seat-service replicas. |
| `SEAT_LOCK_TTL_MS` | Redis seat lock TTL. Defaults to 10000 ms. |
| `SEAT_LOCK_WAIT_MS` | Max time to wait for a contested Redis seat lock. Defaults to 2000 ms. |
| `SEAT_LOCK_RETRY_MS` | Retry interval while waiting for a Redis seat lock. Defaults to 50 ms. |
| `HOLD_EXPIRY_BATCH_SIZE` | Maximum stale holds to expire per cleanup batch. Defaults to 100. |
| `OUTBOX_WORKER_ENABLED` | Set to `false` to disable payment outbox retry worker. Enabled by default. |
| `OUTBOX_WORKER_INTERVAL_MS` | Payment outbox retry polling interval. Defaults to 5000. |
| `OUTBOX_WORKER_BATCH_SIZE` | Payment outbox retry batch size. Defaults to 25. |
| `OUTBOX_MAX_ATTEMPTS` | Max outbox publish attempts before `DEAD`. Defaults to 5. |
| `PRISMA_QUERY_LOG` | Set to `true` to emit Prisma query logs locally. |
| `AUTH_SERVICE_URL` | Server-side URL for auth service. |
| `SEAT_SERVICE_URL` | Server-side URL for seat service. |
| `PAYMENT_SERVICE_URL` | Server-side URL for payment service. |
| `NEXT_PUBLIC_*_SERVICE_URL` | Browser-visible service URLs used by the Next.js frontend. |
| `RABBITMQ_URL` | Optional RabbitMQ connection string for domain events. |

## Scripts

```bash
npm run dev:web       # Next.js frontend on :3000
npm run dev:auth      # Nest auth service on :4001
npm run dev:seat      # Nest seat service on :4002
npm run dev:payment   # Nest payment service on :4003
npm run dev:all       # Start all local services
npm run infra:up      # Start local Postgres and RabbitMQ
npm run db:migrate    # Apply PostgreSQL migrations
npm run db:reset      # Reset local PostgreSQL schema and seed Argon2id users
npm run typecheck     # TypeScript check
npm run lint          # ESLint
npm run test:unit     # Vitest unit tests with mocked repositories/dependencies
npm run test:api      # Start services and run microservice smoke flow
npm run perf:api      # API-only concurrency test, defaults to 100 users competing for 3 seats
npm run build         # Build Next.js frontend
npm test              # typecheck + lint + unit + microservice smoke + build
```

## Docker Compose

Compose file:

```bash
docker compose -f infra/docker-compose.yml up --build
```

The compose setup runs migrations, seeds demo users/seats, and defines separate containers for:

- RabbitMQ
- Redis
- auth-service
- seat-service
- payment-service
- web

This compose file is intended as a local topology demo. The assignment runtime
uses PostgreSQL locally and in the production-shaped deployment path. A larger
production split can move each bounded context to a service-owned schema or
database.

## Terraform

Production-oriented infrastructure skeleton:

```bash
cd infra/terraform
cp terraform.tfvars.example terraform.tfvars
terraform init
terraform plan
```

The Terraform stack models AWS ECS/Fargate services, ECR repositories, an ALB,
RDS Postgres, Secrets Manager, CloudWatch logs, Cloud Map service discovery, and
optional Amazon MQ RabbitMQ. It is not required for local review and creates
billable AWS resources if applied.

## Deployment And Infrastructure

![Deployment architecture](images/deployment-architecture.png)

Local review path:

- Use `npm run dev:all` for fastest local feedback.
- Use `docker compose -f infra/docker-compose.yml up --build` to run the local
  container topology with RabbitMQ.
- Use PostgreSQL with versioned migrations locally and in production.

Production-shaped path:

- Build one Docker image per deployable unit:
  - `apps/web`
  - `apps/auth-service`
  - `apps/seat-service`
  - `apps/payment-service`
- Push images to the ECR repositories created by Terraform.
- Run database migrations against RDS Postgres before shifting traffic.
- Deploy the ECS services from `infra/terraform`.
- Store secrets in Secrets Manager, not in task environment plaintext.
- Route public traffic through the ALB. Internal service calls use Cloud Map
  service discovery.
- Keep RabbitMQ optional in local mode, but use managed RabbitMQ or an external
  broker in production for payment domain events.

Suggested CI/CD stages:

1. `npm ci`
2. `npm run typecheck`
3. `npm run lint`
4. `npm run test:unit`
5. `npm run test:api`
6. `npm run build`
7. Build and tag Docker images with the Git SHA.
8. Push images to ECR.
9. Run `terraform plan`.
10. Apply infrastructure/service updates after review.
11. Run smoke checks against `/health/ready` and the happy-path API flow.

## Deployment Strategy

Recommended strategy: rolling ECS deployments with health checks.

- Deploy services independently because auth, seat, payment, and web have
  different scaling and risk profiles.
- Use immutable image tags, preferably the Git SHA, instead of mutable
  deployment tags.
- Apply database migrations before application rollout. Migrations should be
  backward-compatible for at least one deployment window.
- Roll out backend services before the web app when adding new API capabilities.
- Keep `desired_count >= 2` for production services so ECS can replace tasks
  without full downtime.
- Use ALB target group health checks on `/health/ready`.
- Watch request error rate, latency, payment failure counts, outbox pending
  count, and reservation conflict rate during rollout.

For higher maturity, add blue/green deployment through CodeDeploy or separate
target groups. That would allow traffic shifting by percentage and quick
target-group rollback.

## Rollback Strategy

Application rollback:

- Revert the ECS service task definition to the previous image tag.
- Prefer rolling back one service at a time, starting with the service showing
  elevated errors.
- Keep old images in ECR long enough to support fast rollback.
- Use `/health/ready`, request logs with `x-request-id`, and smoke tests to
  confirm recovery.

Database rollback:

- Prefer forward-only fixes for schema changes.
- Make migrations expand/contract: add nullable columns or new tables first,
  deploy compatible code, backfill, then remove old structures in a later
  release.
- Avoid destructive migrations in the same release as code that depends on
  them.
- If a migration must be reverted, restore from RDS backup/snapshot only after
  assessing data loss and payment consistency impact.

Payment/event rollback:

- Do not delete `OutboxEvent` or `WebhookEvent` rows during rollback.
- If event publishing fails, leave outbox rows `PENDING` for retry rather than
  losing domain events.
- Duplicate provider webhooks are safe because `providerEventId` is unique and
  duplicates are no-op.
- If payment code is rolled back, verify that `PENDING`, `COMPLETED`, `FAILED`,
  and `EXPIRED` transitions remain backward-compatible.

Infrastructure rollback:

- Use Terraform plan review before apply.
- Keep Terraform state remote and locked in a real deployment.
- Roll back by reverting the Terraform change and applying again, except for
  stateful resources such as RDS where data safety takes priority.
- Never destroy production RDS or broker resources as part of routine rollback.

## API Surface

Auth service:

- `POST /auth/login` - web clients receive HttpOnly access/refresh cookies; mobile clients pass `client: "mobile"` and receive `accessToken` plus `refreshToken`.
- `POST /auth/refresh` - rotates the refresh token and issues a new short-lived access token. Web clients use the refresh cookie; mobile clients send `refreshToken` in the JSON body.
- `GET /auth/me` - validates the access token from the access cookie or `Authorization: Bearer <accessToken>`.
- `POST /auth/logout` - revokes the current refresh session and clears auth cookies.

Seat service:

- `GET /seats`
- `POST /reservations`
- `GET /reservations/:id`
- `POST /reservations/:id/cancel`

Payment service:

- `POST /payments`
- `POST /payments/:id/complete`
- `POST /payments/:id/fail`
- `POST /payments/webhooks/mock`

All backend services expose `GET /health`, `GET /health/ready`, and
Prometheus-style `GET /metrics`.

## Reservation Flow

![Reservation flow sequence](images/reservation-flow.png)

Diagram source: [images/reservation-flow.mmd](images/reservation-flow.mmd).

## Security And Concurrency

- Passwords are seeded with Argon2id hashes.
- Access tokens are short-lived signed JWTs containing only identity/session identifiers; auth-service validates them and checks the DB session has not been revoked.
- Refresh tokens are opaque random values stored only as SHA-256 hashes server-side.
- `/auth/refresh` rotates refresh tokens atomically and detects reuse by revoking the token family.
- Web clients use HTTP-only access and refresh cookies; mobile/API clients request token pairs with `client: "mobile"`, send `Authorization: Bearer <accessToken>`, and store refresh tokens in platform-secure storage.
- Seat hold uses Redis-backed distributed per-seat locks when `REDIS_URL` is configured, plus a serializable database transaction, conditional update, and partial unique indexes.
- PostgreSQL partial indexes enforce one active reservation per seat and one active hold per user.
- Payment start is idempotent through unique payment keys.
- Payment complete/fail use HMAC-SHA256 action checksums with `crypto.timingSafeEqual`.
- Mock payment webhooks use HMAC-SHA256 signature verification with timestamp freshness and `WebhookEvent` inbox deduplication.
- Payment terminal transitions append an `OutboxEvent` in the same DB transaction before publishing.
- Payment service runs an outbox retry worker with batch claiming, exponential backoff, max attempts, and `DEAD` status for unrecoverable publish failures.
- Complete/fail races are protected by conditional `PENDING` terminal transitions.
- Route-level rate limiting exists in each service process.
- Logs include `x-request-id` request tracking across services.
- Health and metrics endpoints exist per backend service.

## Production Notes

- Password storage can be avoided in a real product by delegating identity to OIDC/OAuth providers such as Auth0, Cognito, Clerk, or enterprise SSO. This assignment keeps seeded local users for reproducibility.
- Refresh safety is implemented with opaque hashed refresh tokens, rotation, family tracking, atomic reuse detection, and DB-backed revocation for access-token validation. A real deployment should add per-device session management and logout-all UX.
- Web and mobile are both supported at the API layer: HttpOnly cookie token pairs for browser flows and access/refresh token pairs for mobile/API clients.
- A 100-user/3-seat API concurrency scenario is covered by `npm run perf:api`; expected result is exactly 3 confirmed reservations, 97 conflicts, and no overbooking.
- Payment webhooks are verified, deduplicated, and applied idempotently. Outbox rows preserve payment events if publish fails after DB commit, and the payment outbox worker retries them.

## Performance Script

Start backend services first:

```bash
npm run dev:auth
npm run dev:seat
npm run dev:payment
```

Then run:

```bash
PERF_CONCURRENCY=100 npm run perf:api
```

Expected result:

- `3` confirmed reservations
- `97` conflicts
- `0` unexpected failures
- `3` unique reserved seats

## Testing Report

### Unit Tests — `npm run test:unit`

Vitest unit tests with fully mocked repositories and dependencies.
Run time: ~450 ms.

| # | Test | Covers |
|---|---|---|
| 1 | Auth: rejects login with generic error for unknown email | Email normalization, dummy hash, no session created |
| 2 | Payment: rejects complete when checksum is invalid | Guard fires before any DB mutation |
| 3 | Payment: rejects complete when payment belongs to a different user | Cross-user 403 before any DB mutation |
| 4 | Payment: returns existing completed payment without mutation (idempotent complete) | Repeat complete is safe |
| 5 | Payment: rejects complete when the wrong action checksum is supplied | Action-substitution attack blocked |
| 6 | Payment: expires the reservation instead of completing after hold window | Expired hold triggers `expireReservation`, blocks seat update |
| 7 | Payment: releases the held seat and cancels the reservation when payment fails | `cancelReservation` + `releaseHeldSeat` called on fail |
| 8 | Payment: returns existing failed payment without mutation (idempotent fail) | Repeat fail is safe, no double-release |
| 9 | Payment: reuses existing pending payment on second start call | `createPendingPayment` not called when payment already exists |

All 9 tests passed.

---

### Microservice Smoke Test — `npm run test:api`

Integration tests that start all three backend services against a real Postgres database and exercise the full HTTP flow.

| Scenario | Outcome |
|---|---|
| Login (cookie flow) | ✅ |
| `x-request-id` propagation | ✅ |
| Seat hold creation | ✅ |
| Payment start | ✅ |
| Bad checksum rejected (401) | ✅ |
| Payment completion | ✅ |
| Mobile bearer login | ✅ |
| Token refresh rotation | ✅ |
| Refresh token reuse detection + family revocation | ✅ |
| Signed webhook processing | ✅ |
| Duplicate webhook idempotency (no-op) | ✅ |

---

### End-to-End Tests — `npx playwright test`

Playwright browser tests against the full running stack (Chromium).
Run with `HOLD_WINDOW_SECONDS=5` on seat-service to exercise the expiry path.
Run time: ~9.3 s.

| # | Test | Outcome |
|---|---|---|
| 1 | Confirms a seat after mock payment (happy path) | ✅ 1.3 s |
| 2 | Shows confirmed seats as unavailable to another user | ✅ 0.4 s |
| 3 | Does not confirm payment after the hold expires | ✅ 6.0 s |
| 4 | Releases a held seat when the user logs out | ✅ 0.8 s |

All 4 tests passed (4 of 4).

To run E2E tests against the Docker stack:

```bash
# Start stack with short hold window for expiry test
HOLD_WINDOW_SECONDS=5 docker compose -f infra/docker-compose.yml up -d --no-deps seat-service
npm run db:reset
PLAYWRIGHT_BASE_URL=http://localhost:3000 PLAYWRIGHT_SKIP_WEB_SERVER=true npx playwright test
```

---

### Performance / Concurrency — `npm run perf:api`

100 virtual users competing for 3 seats simultaneously against a real Postgres + Redis stack.

| Metric | Result |
|---|---|
| Confirmed reservations | 3 |
| Conflict responses (409) | 97 |
| Unexpected failures | 0 |
| Unique reserved seats | 3 |
| Overbooking | 0 |

```bash
PERF_CONCURRENCY=100 npm run perf:api
```

## Supporting Docs

- [Requirements](docs/requirements.md)
- [Architecture](docs/architecture.md)
- [Review checklist assessment](docs/review-checklist-assessment.md)
- [Architecture Decisions](DECISIONS.md)
- [Terraform deployment skeleton](infra/terraform/README.md)
- [Payment sequence diagram](images/payment-sequence.png)
- [Deployment architecture diagram](images/deployment-architecture.png)
