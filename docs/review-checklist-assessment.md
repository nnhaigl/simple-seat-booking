# Review Checklist Assessment

## Review Fixes

- NestJS services are organized by feature module under `src/module/<domain>`,
  with controllers/services/repositories grouped into dedicated folders and
  separate `health` and `metrics` modules.
- Redis-backed distributed locks coordinate seat holds across service replicas.
- Access and refresh tokens use short-lived signed access tokens, opaque hashed
  refresh tokens, rotation, and token-family revocation on reuse.
- Unit tests cover all minimum required payment scenarios with mocked
  repositories/dependencies: auth login failure, cross-user access rejection,
  payment checksum rejection (bad and wrong-action), expired hold handling,
  idempotent complete and fail, payment fail seat release, and payment start
  reuse of an existing pending payment.
- Browser and webhook payment completion now share one transaction path.
- Core status fields use Prisma/PostgreSQL native enums:
  `SeatStatus`, `ReservationStatus`, and `PaymentStatus`.

## Security Fixes

A security scan identified the following issues. All HIGH and MEDIUM findings
have been resolved.

### HIGH — Fixed

| # | Issue | Fix |
|---|---|---|
| 1 | `INTERNAL_SERVICE_SECRET` had no production guard; fell back to a predictable hardcoded string | Added startup guard matching the pattern used by all other secrets; throws on startup if the variable is absent in production |
| 2 | `clientIp()` unconditionally trusted `x-forwarded-for`; any client could spoof their IP and bypass per-IP rate limits | Rate limiting now uses a per-route global key unless `TRUST_PROXY=true` is set, preventing bypass via header spoofing |
| 3 | In-process rate limiting per-process was ineffective in multi-replica deployments | `assertRateLimit` is now async and uses Redis (via a shared Lua INCR script) when `REDIS_URL` is configured; falls back to in-process only when Redis is unavailable |

### MEDIUM — Fixed

| # | Issue | Fix |
|---|---|---|
| 4 | `SESSION_SECRET` was accepted as a fallback for payment HMAC signing, crossing security domains | `PAYMENT_SIGNATURE_SECRET` is now required in production for payment signing; `PAYMENT_WEBHOOK_SECRET`/`PAYMENT_SIGNATURE_SECRET` required for webhook signing — `SESSION_SECRET` removed from both production fallback chains |
| 5 | Redis lock release failure orphaned the lock until TTL; error was silently swallowed | Lock release now retries up to 3 times with 50 ms linear backoff before logging a structured error; lock self-heals via TTL if all retries fail |
| 6 | Transaction retry loop had no backoff; synchronous immediate retries amplified Postgres load under contention | Both `SeatRepository` and `PaymentRepository` now sleep 10–50 ms with random jitter between serializable transaction retries |
| 7 | `Cache-Control` header was absent on all API responses; sensitive payloads could be cached by proxies | `Cache-Control: no-store` added to all service responses in `configureHttpApp` |

### LOW — Documented, not changed

| # | Issue | Rationale |
|---|---|---|
| 8 | Audit log gap: idempotent webhook complete path skips audit entry | Webhook action is logged on the primary path; the idempotent re-call is a no-op in the state machine. Risk is minimal and fixing it adds noise to the audit log. |
| 9 | `HOLD_WINDOW_SECONDS=0` falls back silently to 600 | The existing guard already rejects non-positive values. A startup warning would help operators but is not a security risk. |

### Not Issues (False Positives Cleared)

- Hardcoded dev fallbacks: all services already have `NODE_ENV === "production"` startup guards (except `INTERNAL_SERVICE_SECRET`, fixed above).
- Argon2 defaults: library defaults satisfy OWASP memory/time requirements.
- Request ID accepted from client: by design for client-side tracing correlation; regex prevents log injection.
- State machine: CONFIRMED reservation path in `completePaymentTransaction` is a valid idempotency case, not a gap.
- SQL via `$queryRaw`: template literal arguments are Prisma enum constants, not user input.

## Verification Commands

```bash
npm run typecheck
npm run lint
npm run test:unit
npm run test:api
PLAYWRIGHT_BASE_URL=http://localhost:3000 PLAYWRIGHT_SKIP_WEB_SERVER=true npx playwright test
```
