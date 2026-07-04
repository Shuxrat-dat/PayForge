# Payforge

[![CI](https://github.com/YOUR_USERNAME/payforge/actions/workflows/ci.yml/badge.svg)](https://github.com/YOUR_USERNAME/payforge/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Node](https://img.shields.io/badge/node-%3E%3D20-brightgreen)

A sandbox payment processing platform in the spirit of Stripe: payment intents, hosted
checkout, wallets with a real ledger, subscriptions with dunning, refunds, disputes and
signed webhooks — built as a portfolio-grade backend to demonstrate how a payments
system is actually put together.

> **No real money moves here.** The card network is simulated with deterministic test
> cards; everything else — idempotency, double-entry style ledger postings, webhook
> signing, retry queues — works the way a production gateway would.

---

## Features

**Payments core**

- Payment intents with a guarded state machine (`REQUIRES_PAYMENT_METHOD → … → SUCCEEDED/FAILED`)
- Asynchronous settlement through a RabbitMQ worker with simulated card-network latency
- Platform fee collection in basis points, rounded in the platform's favor
- Full and partial refunds with over-refund protection
- Disputes with funds held on the merchant balance until resolution
- Hosted checkout sessions with public payment endpoints and automatic expiry

**Money**

- All amounts are `BigInt` minor units — floats never touch money
- Per-currency wallets with row-locked, idempotent ledger postings (`SELECT … FOR UPDATE`)
- Transaction history with fees and net amounts, filterable and searchable
- 12 currencies including zero-decimal (JPY, KRW)

**Billing**

- Plans with day/week/month/year intervals and trial periods
- Subscriptions with period advancement on renewal (Stripe semantics), `cancel_at_period_end`, resume
- Invoices with per-merchant sequential numbers, finalization, voiding
- Dunning: 3 payment attempts 24h apart, then `UNCOLLECTIBLE` invoice + `UNPAID` subscription

**Platform**

- JWT auth with rotating refresh tokens and token-reuse detection (stolen token kills the session chain)
- Email verification and password reset flows via a queue-backed mailer
- RBAC with roles and permissions; admin API for approving merchants and resolving disputes
- API keys (`sk_test_…` / `pk_test_…`) stored as SHA-256 hashes, shown exactly once
- Idempotency keys with response replay and request-hash mismatch detection
- Webhooks with HMAC signatures (`t=…,v1=…`), escalating retries (1m/5m/30m/2h) and a dead-letter state
- Rule-based fraud scoring (velocity via Redis, card sharing, amount anomalies) with ALLOW/REVIEW/BLOCK verdicts
- Redis-backed rate limiting with separate buckets for login, auth, API and public traffic
- Structured Winston logging with request ids, audit trail, in-app notifications
- Health endpoints (`/health/live`, `/health/ready`) that check Postgres, Redis and RabbitMQ

## Architecture

```mermaid
flowchart LR
    subgraph Clients
        DASH[Dashboard / JWT]
        SRV[Merchant server / API key]
        PUB[Hosted checkout page]
    end

    subgraph API["API (Express)"]
        MW[helmet · cors · rate limit · auth · idempotency]
        MODS[Feature modules<br/>controller → service → repository]
    end

    subgraph Async["Worker process"]
        SCHED[Scheduler<br/>renewals · dunning · expiry · webhook retries]
        CONS[Consumers<br/>payment · webhook · email · notification]
    end

    PG[(PostgreSQL<br/>Prisma)]
    RD[(Redis<br/>rate limits · OTP · locks · fraud velocity)]
    MQ[(RabbitMQ<br/>4 queues + retry + DLQ)]
    SMTP[Mailpit / SMTP]
    EXT[Merchant webhook endpoints]

    DASH & SRV & PUB --> MW --> MODS
    MODS --> PG
    MODS --> RD
    MODS -- publish --> MQ
    MQ --> CONS
    SCHED --> PG
    CONS --> PG
    CONS --> SMTP
    CONS -- signed POST --> EXT
```

Both entry points (`src/server.ts` and `src/workers/index.ts`) share the same service
layer, wired in a single explicit composition root ([src/container.ts](src/container.ts)) —
constructor injection, no decorators, no reflection.

### Payment lifecycle

```mermaid
sequenceDiagram
    participant M as Merchant server
    participant API as Payforge API
    participant Q as RabbitMQ
    participant W as Worker
    participant DB as Postgres

    M->>API: POST /payment-intents (Idempotency-Key)
    API->>DB: create intent (REQUIRES_CONFIRMATION)
    API-->>M: 201 + client_secret
    M->>API: POST /payment-intents/:id/confirm
    API->>API: fraud assessment (BLOCK ends here)
    API->>DB: transition to PROCESSING (guarded)
    API->>Q: process_payment_intent
    API-->>M: 200 (PROCESSING)
    Q->>W: job
    W->>W: simulated card network
    W->>DB: one transaction: payment + ledger credit (amount − fee) + txn record
    W->>Q: webhook delivery jobs, receipt email
    W-->>M: signed payment_intent.succeeded webhook
```

### Data model (core entities)

```mermaid
erDiagram
    User ||--o| Merchant : owns
    User ||--o{ Session : has
    Session ||--o{ RefreshToken : rotates
    Merchant ||--o{ ApiKey : authenticates
    Merchant ||--o{ Customer : manages
    Merchant ||--o{ Wallet : holds
    Wallet ||--o{ LedgerEntry : posts
    Customer ||--o{ PaymentMethod : stores
    Merchant ||--o{ PaymentIntent : charges
    PaymentIntent ||--o{ Payment : attempts
    PaymentIntent ||--o{ Refund : reverses
    PaymentIntent ||--o| Dispute : contests
    PaymentIntent ||--o| FraudAssessment : scored-by
    PaymentIntent ||--o| CheckoutSession : from
    Merchant ||--o{ Plan : offers
    Plan ||--o{ Subscription : bills
    Subscription ||--o{ Invoice : generates
    Invoice ||--o| PaymentIntent : paid-by
    Merchant ||--o{ WebhookEndpoint : notifies
    WebhookEndpoint ||--o{ WebhookDelivery : attempts
    WebhookEvent ||--o{ WebhookDelivery : fans-out
```

The full schema (32 models, snake_case mapped, indexed for the actual query patterns —
webhook retry sweeps, renewal scans, dunning) lives in
[prisma/schema.prisma](prisma/schema.prisma).

## Stack

| Layer      | Choice                                                        |
| ---------- | ------------------------------------------------------------- |
| Runtime    | Node.js 20+, TypeScript 5 (strict, `noUncheckedIndexedAccess`) |
| HTTP       | Express 4, Helmet, CORS, cookie-parser                         |
| Data       | PostgreSQL 16, Prisma ORM                                      |
| Cache      | Redis 7 (ioredis) — rate limits, locks, session revocation     |
| Queue      | RabbitMQ 3.13 — direct exchange, per-queue retry + DLQ         |
| Auth       | argon2id, JWT access + opaque rotating refresh tokens          |
| Validation | Zod DTOs + Zod-parsed environment                              |
| Docs       | OpenAPI 3 + Swagger UI at `/docs`                              |
| Tests      | Jest, Supertest, ts-jest                                       |
| Tooling    | ESLint 9 (flat, type-aware), Prettier, GitHub Actions          |

## Getting started

### With Docker (recommended)

```bash
git clone https://github.com/YOUR_USERNAME/payforge.git
cd payforge
docker compose up --build
```

This starts Postgres, Redis, RabbitMQ (management UI on `:15672`, `payforge`/`payforge`),
Mailpit (`:8025`), runs migrations + seed, then boots the API on `:3000` and the worker.

Seeded accounts:

| Account  | Email                | Password              |
| -------- | -------------------- | --------------------- |
| Admin    | `admin@payforge.dev` | `admin-payforge-2026` |
| Merchant | `demo@payforge.dev`  | `demo-payforge-2026`  |

The seed also prints a ready-to-use `sk_test_…` key for the demo merchant
(check the `migrate` container logs).

### Local development

```bash
cp .env.example .env            # fill in the two secrets
docker compose up postgres redis rabbitmq mailpit -d
npm install
npx prisma migrate dev
npm run db:seed
npm run dev                     # API with hot reload
npm run dev:worker              # worker, in a second terminal
```

Swagger UI: <http://localhost:3000/docs> · Mailpit inbox: <http://localhost:8025>

### Test cards

| Number             | Result                          |
| ------------------ | ------------------------------- |
| `4242424242424242` | Succeeds                        |
| `4000000000000002` | Declined (`card_declined`)      |
| `4000000000009995` | Declined (`insufficient_funds`) |
| `4000000000000069` | Declined (`expired_card`)       |
| `4000000000000119` | Declined (`processing_error`)   |

Any other Luhn-valid number succeeds. PANs are validated, fingerprinted and discarded —
only brand + last4 are stored. CVCs are never persisted.

## API in five minutes

```bash
# 1. Charge a customer (server-to-server, secret key)
curl -s http://localhost:3000/api/v1/customers \
  -H "Authorization: Bearer $SK" -H "Content-Type: application/json" \
  -d '{"email":"buyer@example.com","name":"Buyer"}'

curl -s http://localhost:3000/api/v1/customers/$CUSTOMER/payment-methods \
  -H "Authorization: Bearer $SK" -H "Content-Type: application/json" \
  -d '{"cardNumber":"4242424242424242","expMonth":12,"expYear":2030,"cvc":"123"}'

curl -s http://localhost:3000/api/v1/payment-intents \
  -H "Authorization: Bearer $SK" -H "Content-Type: application/json" \
  -H "Idempotency-Key: order-1042" \
  -d '{"amount":10000,"currency":"USD","customerId":"'$CUSTOMER'","paymentMethodId":"'$PM'"}'

curl -s -X POST http://localhost:3000/api/v1/payment-intents/$PI/confirm \
  -H "Authorization: Bearer $SK" -H "Content-Type: application/json" -d '{}'

# 2. Watch the money arrive (fee already deducted)
curl -s http://localhost:3000/api/v1/wallets -H "Authorization: Bearer $SK"
```

Conventions:

- **Auth** — dashboard endpoints take a JWT, server endpoints take `sk_test_…`;
  merchant-scoped reads accept either.
- **Idempotency** — send `Idempotency-Key` on any POST; replays return the stored
  response with `Idempotent-Replayed: true`, payload mismatches are rejected with 422.
- **Pagination** — `?page=&pageSize=` (max 100), responses carry a `pagination` block.
- **Errors** — always `{ "error": { "code", "message", "details?", "requestId?" } }`.
- **Money** — integers in minor units, everywhere.

### Verifying webhook signatures

```ts
import { createHmac, timingSafeEqual } from 'node:crypto';

function verify(secret: string, body: string, header: string): boolean {
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=')));
  if (Math.abs(Date.now() / 1000 - Number(parts.t)) > 300) return false; // replay guard
  const expected = createHmac('sha256', secret).update(`${parts.t}.${body}`).digest('hex');
  return timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1));
}
```

## Project structure

```
src/
├── config/          env (zod-validated), winston logger
├── infra/           prisma, redis, rabbitmq (topology + retry/DLQ), mailer
├── middleware/      auth (JWT / API key / either), validation, rate limits,
│                    idempotency, request context, error handler
├── modules/         19 feature modules: controller → service → repository
│   ├── payment-intents/   incl. payment-processor.ts — the settlement engine
│   ├── wallets/           row-locked ledger postings
│   ├── webhooks/          emit, sign, deliver, retry
│   └── …
├── queues/          queue contracts + MessageBus abstraction
├── workers/         consumers, scheduler (redis-locked interval jobs), email templates
├── container.ts     explicit composition root
├── app.ts           express assembly
└── server.ts        bootstrap + graceful shutdown
```

## Testing

```bash
npm run test:unit           # pure logic: money, ledger rules, auth service, fraud, signatures
npm run test:integration    # real Postgres + Redis, full HTTP flows via supertest
npm run test:coverage
```

Integration tests replace RabbitMQ with an in-memory bus the test controls, so a test
can confirm a payment, "run the worker" deterministically, and assert on the settled
wallet balance. Flows covered end-to-end: registration → email verification → login →
refresh rotation → token-reuse detection; charge → settle → refund; checkout by a guest
customer; idempotency replay semantics; merchant data isolation.

CI runs lint, format check, typecheck, both test suites (with service containers) and
the production build on every push.

## Environment variables

| Variable                 | Default                 | Purpose                             |
| ------------------------ | ----------------------- | ----------------------------------- |
| `PORT`                   | `3000`                  | API port                            |
| `DATABASE_URL`           | —                       | Postgres connection string          |
| `REDIS_URL`              | —                       | Redis connection string             |
| `RABBITMQ_URL`           | —                       | AMQP connection string              |
| `JWT_ACCESS_SECRET`      | —                       | HS256 secret, min 32 chars          |
| `JWT_ACCESS_TTL_SECONDS` | `900`                   | Access token lifetime               |
| `REFRESH_TOKEN_TTL_DAYS` | `30`                    | Session/refresh lifetime            |
| `COOKIE_SECRET`          | —                       | cookie-parser secret, min 32 chars  |
| `SMTP_HOST` / `SMTP_PORT`| `localhost` / `1025`    | Mail transport (Mailpit in dev)     |
| `CORS_ORIGINS`           | —                       | Comma-separated allowed origins     |
| `DASHBOARD_URL`          | `http://localhost:5173` | Base for links in emails            |
| `TRUST_PROXY`            | `false`                 | Set `true` behind a reverse proxy   |

Full list with comments: [.env.example](.env.example).

## Design decisions worth reading

- **Integer money.** Amounts are `BigInt` cents end to end; JSON serializers convert to
  numbers only at the API boundary (safely below 2^53). Fees round *up* so the platform
  never undercollects a fractional cent.
- **Ledger before balance.** A wallet's balance is only ever changed together with a
  ledger entry, inside one transaction, under `SELECT … FOR UPDATE`. Entries carry an
  `entryKey` unique per wallet, which makes worker retries idempotent by construction.
- **Guarded state transitions.** Status changes use `UPDATE … WHERE status IN (…)` and
  check the affected row count — two workers can race, only one settles.
- **Refresh token rotation with reuse detection.** Every refresh burns the token and
  issues a new one; presenting a burned token revokes the whole session chain and writes
  a security audit event. Revocations propagate to already-issued access tokens through
  a short-TTL Redis marker.
- **Queue retries vs. webhook retries.** Transient consumer failures ride a per-queue
  retry queue (TTL + dead-letter back to the work queue, max 5 attempts, then DLQ).
  Webhook delivery failures are *scheduled* instead (1m/5m/30m/2h) because a dead
  endpoint should not clog the queue for hours.
- **CSRF posture.** The API is a bearer-token API; the refresh token is the only cookie,
  and it is `httpOnly` + `SameSite=Strict` + path-scoped to `/api/v1/auth`, which keeps
  the classic CSRF vector closed without a token dance.

## Screenshots

> _Placeholders — add your own after running the stack._

| Swagger UI | RabbitMQ queues | Mailpit inbox |
| ---------- | --------------- | ------------- |
| `docs/img/swagger.png` | `docs/img/rabbitmq.png` | `docs/img/mailpit.png` |

## Future improvements

- Payouts to merchant bank accounts (settlement batches, T+2 schedules)
- Multi-currency FX conversion with rate snapshots per transaction
- Connect-style platform accounts (charges on behalf of sub-merchants)
- Cursor-based pagination for very large collections
- Outbox pattern for webhook emission (currently emitted post-commit)
- OpenTelemetry traces and Prometheus metrics endpoint
- Payment method vaulting behind a separate tokenization service

## License

[MIT](LICENSE)
