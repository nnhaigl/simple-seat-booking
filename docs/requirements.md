# Requirements

## Source

This document is derived from `docs/Technical Assignment.pdf`.

The assignment asks for a small public seat reservation platform built with any
TypeScript stack. The goal is not production completeness; the goal is to show
senior engineering judgment around architecture, security, operational
awareness, reliability, edge cases, trade-offs, and the ability to explain
compromises.

The expected focused implementation time is approximately 2 hours.

## Source Assignment Summary

Build an application that:

- Uses a TypeScript stack.
- Displays 3 available seats.
- Allows authenticated users to reserve seats.
- Supports login with a session expiry of 90 days.
- Allows a user to select a seat.
- Allows the user to proceed to payment.
- Successfully reserves the selected seat only after payment completion.

Candidates may choose their preferred:

- Framework.
- Database.
- Infrastructure approach.
- Authentication provider.
- Mock payment provider.
- Deployment method.

The submission should include:

- Source code.
- README documentation.
- Setup instructions.
- Environment configuration guidance.
- Supporting scripts or documentation required to run the project locally.

## Evaluation Focus

The assignment explicitly evaluates:

- Engineering judgment.
- System design thinking.
- Software quality.
- Operational awareness.
- Security considerations.
- Handling of edge cases and failure cases.
- System reliability.
- Thoughtful trade-offs and compromises.

## Functional Requirements

### Authentication

- A user must be authenticated before reserving a seat.
- Refresh sessions must expire after 90 days, and access tokens should be short-lived.
- The implementation must make a clear, defensible choice for session storage
  and validation.
- Authenticated API actions must identify the current user server-side.
- Browser clients should use HTTP-only cookies.
- Mobile/API clients should be supportable without browser cookies.
- If internal credentials are used, password hashes must be strong and the
  submission should explain how production systems could avoid password storage
  through OAuth/OIDC/SSO.

### Seat Inventory

- The system starts with exactly 3 seats.
- The UI must show the current availability of the 3 seats.
- Seat labels should be stable and easy to inspect locally, for example
  `A1`, `A2`, and `A3`.

### Reservation Flow

- A logged-in user can select an available seat.
- A selected seat should be protected from double booking while the user
  proceeds to payment.
- A reservation becomes final only after successful payment completion.
- A second user must not be able to successfully reserve the same seat once it
  has been reserved.

### Payment Flow

- Payment is mocked; no real payment provider is required by the source
  assignment.
- The mock payment flow must allow the user to proceed from selected seat to
  payment completion.
- Successful payment completion must confirm the reservation.
- Failed, cancelled, duplicated, or stale payment actions should leave the
  reservation and seat state consistent.
- Mock provider webhook handling should be safe against tampering and duplicate
  delivery if implemented.

## Derived Implementation Requirements

These are not all spelled out in the PDF, but they are necessary to demonstrate
the requested engineering judgment for a business-critical workflow.

### Temporary Holds

- Selecting a seat should create a temporary hold before payment completion.
- Holds must have an expiry time.
- Expired holds must not permanently block seats.
- Payment should only be allowed for a valid, unexpired hold owned by the user.

### State Model

Reservation states should be explicit:

- `HELD`: seat is temporarily held for a user.
- `CONFIRMED`: payment completed and seat is permanently reserved.
- `EXPIRED`: hold expired before payment completion.
- `CANCELLED`: user or payment flow cancelled before completion.

Seat states should be explicit:

- `AVAILABLE`: seat can be selected.
- `HELD`: seat is temporarily held.
- `RESERVED`: seat is permanently reserved.

Payment states should be explicit:

- `PENDING`: payment has started but is not terminal.
- `COMPLETED`: payment succeeded.
- `FAILED`: payment failed or was cancelled.
- `EXPIRED`: payment can no longer complete because the hold expired.

### Reliability

- Seat confirmation must be transactional.
- The system must prevent double booking.
- Concurrent attempts to reserve the same seat must result in one winner and
  one or more explicit conflicts.
- Payment completion must be idempotent.
- Repeated payment completion for an already confirmed reservation should
  return the existing success state instead of creating duplicate confirmations.
- Payment failure should release the held seat when appropriate.
- Payment after hold expiry should not confirm the reservation.
- Payment state changes that emit integration events should not lose the event
  if the process crashes after the database commit.
- Provider webhook retries or duplicates should be idempotent.

### Security

- Authentication cookies should be HTTP-only if cookie-based auth is used.
- Passwords must not be stored in plaintext.
- Session tokens should not be stored raw server-side.
- Long-lived opaque refresh tokens should support rotation and reuse detection.
- Server-side authorization must verify that users can only act on their own
  reservations and payments.
- Environment secrets must not be committed.
- Mock payment actions should be protected against trivial tampering. In this
  implementation, action-specific HMAC checksums are used for complete/fail
  actions.
- Mock payment webhooks should use HMAC verification and timestamp freshness.

### Operability

- Local setup must be simple and reproducible.
- Database seeding must create the 3 seats and at least one demo user.
- README must explain setup, environment variables, scripts, and trade-offs.
- Failure cases should return clear API responses.
- Health/readiness endpoints are useful production-readiness signals even
  though they are not explicitly required by the PDF.
- Request logs should include a correlation id, exposed as `x-request-id`, so a
  reviewer can trace a flow across services.

### Maintainability

- Business rules should live in server-side service functions, not only in UI
  event handlers.
- Reservation and payment transitions should be explicit and reviewable.
- Important architecture decisions and trade-offs should be documented.

## Required Edge Cases To Cover

The source assignment asks candidates to demonstrate practical handling of
failure cases and reliability. For this workflow, the important edge cases are:

- Two users attempt to reserve the same seat at the same time.
- A user refreshes or revisits the payment page.
- Payment completion is submitted more than once.
- Payment failure or cancellation releases the seat.
- Payment succeeds after the hold has expired.
- A user logs out while a hold exists.
- A user attempts to access or pay for another user's reservation.
- The system starts from a clean local database and still has exactly 3 seats.
- A mobile/API client authenticates with an access bearer token and rotates with a refresh token.
- Refresh token/session reuse is detected and blocked.
- Duplicate provider webhook events are accepted as no-op.

## Testing Expectations

Minimum useful tests:

- Login and authenticated access.
- Unauthenticated access is rejected.
- Cross-user reservation/payment access is rejected.
- Seat hold creation.
- Same-seat race: concurrent requests should produce one success and one
  conflict.
- Payment start reuses a pending payment for the same reservation.
- Payment completion confirms reservation and reserves the seat.
- Repeated payment completion is idempotent.
- Payment failure releases the held seat.
- Payment after hold expiry is rejected and releases the seat.
- End-to-end happy path: login -> select seat -> payment -> reserved.

Stronger tests:

- API-level concurrency tests using the running app and real database.
- Complete-vs-fail race on the same payment.
- Missing, malformed, wrong-action, or wrong-payment payment checksum.
- Performance/concurrency smoke test with 10 users competing for 3 seats.
- Stronger contention test with 100 users competing for 3 seats.
- Signed webhook success and duplicate webhook no-op.

## Out Of Scope For The Source Assignment

These are not required by the PDF, though they may be useful production
extensions:

- Real payment provider integration.
- PCI/payment card handling.
- Real Stripe webhook processing.
- Production-grade webhook worker, retry UI, and dead-letter operations.
- Real email, password reset, OAuth, or SSO.
- Admin panel for managing seats.
- Production deployment automation.
- Redis, distributed locks, pub/sub, or queue workers.
- Background worker infrastructure.
- Complex seat maps beyond 3 fixed seats.

## Acceptance Criteria

- A reviewer can run the project locally from the README.
- A reviewer can log in with a seeded user.
- The UI shows exactly 3 seats and their current availability.
- A logged-in user can select a seat and proceed to mock payment.
- The seat becomes permanently reserved only after successful payment.
- A second user cannot reserve or confirm the same seat.
- Failure and expiry paths leave seat and reservation state consistent.
- The README explains key trade-offs and production considerations.
