# Architecture

## Overview

The current solution is split into a Next.js frontend and three NestJS backend
services:

- `apps/web`: browser UI only.
- `apps/auth-service`: login, logout, session validation, token refresh.
- `apps/seat-service`: seat inventory, temporary holds, reservation ownership,
  expiry cleanup, and logout hold release.
- `apps/payment-service`: mock payment lifecycle, checksum-protected browser
  actions, provider-style webhook handling, inbox deduplication, and payment
  outbox events.

Each backend service uses a standard NestJS module boundary:

- `src/app.module.ts` imports service-local feature modules.
- `src/module/<domain>/<domain>.module.ts` wires feature controllers and
  providers.
- Feature code is grouped into `controllers`, `services`, `repositories`,
  `presenters`, `workers`, and `webhooks` folders where applicable.
- `src/module/health` and `src/module/metrics` are separate operational
  modules.

The core business invariant is:

> A seat is permanently reserved only after payment completion, and no
> concurrent path may reserve the same seat twice.

## Runtime Topology

```mermaid
flowchart LR
  Browser[Browser or Mobile Client]
  Web[Next.js Web App]
  Auth[auth-service :4001]
  Seat[seat-service :4002]
  Payment[payment-service :4003]
  DB[(PostgreSQL)]
  Rabbit[(RabbitMQ)]

  Browser --> Web
  Browser --> Auth
  Browser --> Seat
  Browser --> Payment
  Web --> Auth
  Web --> Seat
  Web --> Payment
  Seat --> Auth
  Payment --> Auth
  Auth --> DB
  Seat --> DB
  Payment --> DB
  Payment --> Rabbit
```

Local development and production-shaped deployment use PostgreSQL with
versioned Prisma migrations. A larger production split can move each bounded
context to its own schema or database.

## Request Tracking

Every Nest service installs shared backend middleware from
`packages/backend-core`.

- Incoming `x-request-id` is reused if valid.
- Missing request ids are generated.
- The same request id is returned in the response header.
- Service-to-service auth calls propagate `x-request-id`.
- HTTP logs, audit logs, error responses, and domain event logs include the
  request id.

This gives correlation-level observability without full distributed tracing.

## Authentication

The assignment keeps local seeded credentials for reproducibility. Passwords
are stored as Argon2id hashes.

Production direction: delegate identity to OIDC/OAuth/SSO where possible so the
application does not store passwords directly.

### Token Model

Authentication uses a short-lived access token and a rotating refresh token:

- Access tokens are signed JWTs with `sub`-equivalent user id, email, session id,
  family id, issued-at, expiry, and a token id.
- Auth-service verifies the JWT signature and checks the referenced DB session is
  not expired or revoked, so logout and refresh-token reuse can invalidate access
  before the JWT expiry.
- Refresh tokens are opaque random values. The server stores only
  `SHA-256(refreshToken)` as `Session.refreshTokenHash`.
- Browser clients receive HTTP-only access and refresh cookies. The refresh cookie
  is scoped to `/auth`.
- Mobile/API clients can request `client: "mobile"` at login, use
  `Authorization: Bearer <accessToken>`, and send the refresh token only to
  `POST /auth/refresh`.
- `POST /auth/refresh` rotates the refresh token atomically.
- Reuse of a revoked refresh token revokes the full session family.

Important fields:

- `refreshTokenHash`
- `familyId`
- `rotatedToRefreshTokenHash`
- `revokedAt`
- `reuseDetectedAt`
- `expiresAt`

## Seat Reservation Model

Seats are fixed to three seeded rows: `A1`, `A2`, `A3`.

Seat states:

- `AVAILABLE`
- `HELD`
- `RESERVED`

Reservation states:

- `HELD`
- `CONFIRMED`
- `EXPIRED`
- `CANCELLED`

### Create Hold

The hold flow is:

1. Authenticate through `auth-service`.
2. Acquire a per-seat lock. Without `REDIS_URL`, this is an in-process keyed
   mutex. With `REDIS_URL`, it also uses Redis `SET NX PX` plus token-checked Lua
   release so multiple `seat-service` replicas coordinate the same `seatId`.
3. Start a serializable PostgreSQL transaction.
4. Expire stale holds lazily.
5. Create a `HELD` reservation with `holdExpiresAt`.
6. Conditionally update the seat from `AVAILABLE` or expired `HELD` to `HELD`.
7. If the conditional update fails, cancel the new reservation and return
   `409`.

Correctness does not depend on the mutex or Redis lock. The database enforces
the invariant with conditional updates and partial unique indexes:

```sql
CREATE UNIQUE INDEX "Reservation_active_seat_key"
  ON "Reservation"("seatId")
  WHERE "status" IN ('HELD', 'CONFIRMED');

CREATE UNIQUE INDEX "Reservation_active_user_hold_key"
  ON "Reservation"("userId")
  WHERE "status" = 'HELD';
```

Stale hold cleanup claims bounded batches with `FOR UPDATE SKIP LOCKED`, which
lets multiple replicas run cleanup without locking the full table.

## Payment Model

Payment states:

- `PENDING`
- `COMPLETED`
- `FAILED`
- `EXPIRED`

Payment records include:

- `providerRef`
- `idempotencyKey`
- `reservationId`

`providerRef` and `idempotencyKey` are unique.

### Browser Mock Payment

The browser demo flow uses action-specific checksums:

- `POST /payments/:id/complete`
- `POST /payments/:id/fail`
- header: `x-payment-checksum`

The checksum is an HMAC-SHA256 over payment id, reservation id, provider ref,
idempotency key, and action. Verification uses `crypto.timingSafeEqual`.

### Provider-Style Webhook

The mock provider webhook endpoint is:

- `POST /payments/webhooks/mock`
- headers:
  - `x-webhook-timestamp`
  - `x-webhook-signature`
- body:
  - `eventId`
  - `type`: `payment.completed` or `payment.failed`
  - `providerRef`

Webhook handling:

1. Verify HMAC-SHA256 signature.
2. Reject stale timestamps.
3. Insert into `WebhookEvent` using `providerEventId` as a unique key.
4. Duplicate events are accepted as no-op.
5. Apply the same idempotent payment state machine as browser actions.
6. Mark the webhook `PROCESSED` or `FAILED`.

## Outbox Events

Payment terminal transitions append an `OutboxEvent` row in the same database
transaction as the payment/reservation state change.

After commit:

- If `RABBITMQ_URL` is configured, the event is published to RabbitMQ.
- Without RabbitMQ, the event is logged to stdout for local reproducibility.
- Successful publish marks the outbox row `PUBLISHED`.
- If publish fails after commit, the outbox row remains retryable.
- `payment-service` runs an outbox worker that claims due rows with
  `FOR UPDATE SKIP LOCKED`, retries with exponential backoff, and marks rows
  `DEAD` after `OUTBOX_MAX_ATTEMPTS`.

## Main Flow

![Payment and reservation sequence](../images/payment-sequence.png)

```mermaid
sequenceDiagram
  participant C as Client
  participant A as auth-service
  participant S as seat-service
  participant P as payment-service
  participant DB as Database
  participant MQ as RabbitMQ/stdout

  C->>A: POST /auth/login
  A->>DB: Store hashed refresh token family
  A-->>C: HttpOnly cookies or access/refresh token pair

  C->>S: POST /reservations
  S->>A: GET /auth/me
  S->>DB: Transactionally create hold
  S-->>C: Reservation HELD

  C->>P: POST /payments
  P->>A: GET /auth/me
  P->>DB: Create or reuse PENDING payment
  P-->>C: Payment + action checksums

  C->>P: POST /payments/:id/complete
  P->>A: GET /auth/me
  P->>DB: Complete payment + confirm reservation + reserve seat + append outbox
  P->>MQ: Publish payment.completed
  P-->>C: Payment COMPLETED
```

## API Surface

Auth service:

- `POST /auth/login`
- `POST /auth/refresh`
- `GET /auth/me`
- `POST /auth/logout`
- `GET /health`
- `GET /health/ready`
- `GET /metrics`

Seat service:

- `GET /seats`
- `POST /reservations`
- `GET /reservations/:id`
- `POST /reservations/:id/cancel`
- `POST /internal/users/:userId/logout-release`
- `GET /health`
- `GET /health/ready`
- `GET /metrics`

Payment service:

- `POST /payments`
- `POST /payments/:id/complete`
- `POST /payments/:id/fail`
- `POST /payments/webhooks/mock`
- `GET /health`
- `GET /health/ready`
- `GET /metrics`

## Configuration

Core environment variables:

- `DATABASE_URL`
- `WEB_ORIGIN`
- `SESSION_COOKIE_NAME`
- `ACCESS_TOKEN_TTL_SECONDS`
- `REFRESH_TOKEN_TTL_SECONDS`
- `ACCESS_TOKEN_SECRET`
- `SESSION_SECRET`
- `PAYMENT_SIGNATURE_SECRET`
- `PAYMENT_WEBHOOK_SECRET`
- `INTERNAL_SERVICE_SECRET`
- `HOLD_WINDOW_SECONDS`
- `REDIS_URL`
- `SEAT_LOCK_TTL_MS`
- `SEAT_LOCK_WAIT_MS`
- `SEAT_LOCK_RETRY_MS`
- `HOLD_EXPIRY_BATCH_SIZE`
- `AUTH_SERVICE_URL`
- `SEAT_SERVICE_URL`
- `PAYMENT_SERVICE_URL`
- `NEXT_PUBLIC_AUTH_SERVICE_URL`
- `NEXT_PUBLIC_SEAT_SERVICE_URL`
- `NEXT_PUBLIC_PAYMENT_SERVICE_URL`
- `RABBITMQ_URL`
- `OUTBOX_WORKER_ENABLED`
- `OUTBOX_WORKER_INTERVAL_MS`
- `OUTBOX_WORKER_BATCH_SIZE`
- `OUTBOX_MAX_ATTEMPTS`
- `PRISMA_QUERY_LOG`

Use `.env.example` as the local template.

## Testing Strategy

Automated checks:

- `npm run typecheck`
- `npm run lint`
- `npm run test:unit`
- `npm run test:api`
- `npm run build`
- `npm test`

The microservice smoke test covers:

- Login.
- Request id propagation.
- Seat hold.
- Payment start.
- Bad checksum rejection.
- Payment completion.
- Mobile bearer login.
- Token refresh rotation and reuse detection.
- Signed webhook processing.
- Duplicate webhook idempotency.

The API performance script covers:

- 100 concurrent users.
- 3 seats.
- Expected result: 3 confirmed reservations, 97 conflicts, 0 failures.

Run it after starting the backend services:

```bash
npm run dev:auth
npm run dev:seat
npm run dev:payment
PERF_CONCURRENCY=100 npm run perf:api
```

## Production Considerations

![Deployment architecture](../images/deployment-architecture.png)

- Give each service its own schema/database boundary if team ownership or scale
  requires it.
- Use `infra/terraform` as the production infrastructure skeleton for ECS
  Fargate, ALB, RDS Postgres, Secrets Manager, CloudWatch, Cloud Map, ECR, and
  optional Amazon MQ RabbitMQ.
- Replace browser-facing direct service URLs with an API gateway or BFF.
- Use managed Redis for seat contention locks and distributed rate limiting.
- Replace mock webhook verification with the provider SDK or provider-required
  signature format.
- Prefer OIDC/OAuth/SSO over internal password storage.
- Add durable audit storage, tracing, dashboards, and richer business metrics.
