# Payforge

[![CI](https://github.com/YOUR_USERNAME/payforge/actions/workflows/ci.yml/badge.svg)](https://github.com/YOUR_USERNAME/payforge/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Node](https://img.shields.io/badge/node-%3E%3D20-brightgreen)

Песочница платёжного шлюза в духе Stripe: payment intents, hosted checkout, кошельки с леджером, подписки с dunning, рефанды, диспуты и подписанные вебхуки. Портфолио-бэкенд, который показывает, как на самом деле собирается платёжная система.

> **Реальные деньги здесь не двигаются.** Карточная сеть симулируется тестовыми картами; всё остальное — идемпотентность, проводки по леджеру, подпись вебхуков, очереди ретраев — работает как у боевого шлюза.

---

## Возможности

**Платежи**

- Payment intents с защищённым стейт-машиной (`REQUIRES_PAYMENT_METHOD → … → SUCCEEDED/FAILED`)
- Асинхронный клиринг через воркер RabbitMQ с имитацией задержки сети
- Комиссия платформы в basis points, округление вверх в пользу платформы
- Полные и частичные рефанды с защитой от перевозврата
- Диспуты с холдом средств на балансе мерчанта до решения
- Hosted checkout с публичными эндпоинтами и автоистечением сессий

**Деньги**

- Суммы только в `BigInt` (минорные единицы) — float к деньгам не допускается
- Кошельки по валютам с `SELECT … FOR UPDATE` и идемпотентными проводками
- История транзакций с комиссией и net-суммой
- 12 валют, включая zero-decimal (JPY, KRW)

**Биллинг**

- Планы с интервалами day/week/month/year и триалом
- Подписки с продлением периода (семантика Stripe), `cancel_at_period_end`, resume
- Счета с последовательной нумерацией, финализацией и void
- Dunning: 3 попытки оплаты с интервалом 24ч, затем `UNCOLLECTIBLE` + `UNPAID`

**Платформа**

- JWT + ротация refresh-токенов и детект повторного использования (украденный токен убивает всю цепочку сессии)
- Верификация email и сброс пароля через очередь писем
- RBAC; админ-API для апрува мерчантов и резолва диспутов
- API-ключи (`sk_test_…` / `pk_test_…`) хранятся как SHA-256, показываются один раз
- Idempotency-Key с реплеем ответа и проверкой хеша тела
- Вебхуки с HMAC (`t=…,v1=…`), ретраи 1м/5м/30м/2ч и dead-letter
- Fraud-скоринг (velocity в Redis, шаринг карты, аномалии суммы) → ALLOW/REVIEW/BLOCK
- Rate limiting в Redis (login / auth / API / public)
- Структурированные логи Winston, audit trail, in-app уведомления
- Health: `/health/live`, `/health/ready` (Postgres, Redis, RabbitMQ)

## Архитектура

```mermaid
flowchart LR
    subgraph Clients
        DASH[Dashboard / JWT]
        SRV[Сервер мерчанта / API key]
        PUB[Hosted checkout]
    end

    subgraph API["API (Express)"]
        MW[helmet · cors · rate limit · auth · idempotency]
        MODS[Модули<br/>controller → service → repository]
    end

    subgraph Async["Воркер"]
        SCHED[Планировщик<br/>renewals · dunning · expiry · webhook retries]
        CONS[Консьюмеры<br/>payment · webhook · email · notification]
    end

    PG[(PostgreSQL<br/>Prisma)]
    RD[(Redis<br/>rate limits · OTP · locks · fraud)]
    MQ[(RabbitMQ<br/>4 очереди + retry + DLQ)]
    SMTP[Mailpit / SMTP]
    EXT[Webhook-эндпоинты мерчанта]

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

Оба входа (`src/server.ts` и `src/workers/index.ts`) используют один слой сервисов из [src/container.ts](src/container.ts) — явная композиция, без декораторов и reflection.

### Жизненный цикл платежа

```mermaid
sequenceDiagram
    participant M as Сервер мерчанта
    participant API as Payforge API
    participant Q as RabbitMQ
    participant W as Воркер
    participant DB as Postgres

    M->>API: POST /payment-intents (Idempotency-Key)
    API->>DB: создать intent (REQUIRES_CONFIRMATION)
    API-->>M: 201 + client_secret
    M->>API: POST /payment-intents/:id/confirm
    API->>API: fraud assessment (BLOCK — стоп)
    API->>DB: переход в PROCESSING
    API->>Q: process_payment_intent
    API-->>M: 200 (PROCESSING)
    Q->>W: job
    W->>W: симуляция карточной сети
    W->>DB: одна транзакция: payment + credit (amount − fee) + txn
    W->>Q: вебхуки, письмо-чек
    W-->>M: signed payment_intent.succeeded
```

### Модель данных (ядро)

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

Полная схема (32 модели) — в [prisma/schema.prisma](prisma/schema.prisma).

## Стек

| Слой       | Выбор                                                          |
| ---------- | -------------------------------------------------------------- |
| Runtime    | Node.js 20+, TypeScript 5 (strict, `noUncheckedIndexedAccess`) |
| HTTP       | Express 4, Helmet, CORS, cookie-parser                         |
| Данные     | PostgreSQL 16, Prisma ORM                                      |
| Кэш        | Redis 7 (ioredis)                                              |
| Очереди    | RabbitMQ 3.13 — direct exchange, retry + DLQ                   |
| Auth       | argon2id, JWT + opaque rotating refresh tokens                 |
| Валидация  | Zod DTO + Zod-парсинг env                                      |
| Документация | OpenAPI 3 + Swagger UI на `/docs`                            |
| Тесты      | Jest, Supertest, ts-jest                                       |
| CI         | ESLint 9, Prettier, GitHub Actions                             |

## Быстрый старт

### Docker (рекомендуется)

```bash
git clone https://github.com/YOUR_USERNAME/payforge.git
cd payforge
docker compose up --build
```

Поднимаются Postgres, Redis, RabbitMQ (UI `:15672`, логин/пароль `payforge`/`payforge`), Mailpit (`:8025`), миграции + seed, API на **`:3002`** и воркер.

| Аккаунт  | Email                | Пароль                |
| -------- | -------------------- | --------------------- |
| Admin    | `admin@payforge.dev` | `admin-payforge-2026` |
| Merchant | `demo@payforge.dev`  | `demo-payforge-2026`  |

Seed печатает готовый `sk_test_…` в логах контейнера `migrate`.

> **Порты на хосте.** Postgres проброшен на `5433`, API — на `3002`, чтобы не конфликтовать с локальным Postgres на `5432` и другими приложениями на `3000`/`3001`.

### Локальная разработка

```bash
cp .env.example .env            # задайте два секрета (мин. 32 символа)
docker compose up postgres redis rabbitmq mailpit -d
npm install
npx prisma migrate dev
npm run db:seed
npm run dev                     # API с hot reload
npm run dev:worker              # воркер во втором терминале
```

- Swagger: <http://localhost:3002/docs>
- Mailpit: <http://localhost:8025>

### Тестовые карты

| Номер              | Результат                       |
| ------------------ | ------------------------------- |
| `4242424242424242` | Успех                           |
| `4000000000000002` | Decline (`card_declined`)       |
| `4000000000009995` | Decline (`insufficient_funds`)  |
| `4000000000000069` | Decline (`expired_card`)        |
| `4000000000000119` | Decline (`processing_error`)    |

Любой другой Luhn-валидный номер проходит. PAN проверяется, fingerprint считается, сам номер не хранится — только brand + last4. CVC не сохраняется никогда.

## API за пять минут

```bash
# 1. Списать с клиента (server-to-server, secret key)
curl -s http://localhost:3002/api/v1/customers \
  -H "Authorization: Bearer $SK" -H "Content-Type: application/json" \
  -d '{"email":"buyer@example.com","name":"Buyer"}'

curl -s http://localhost:3002/api/v1/customers/$CUSTOMER/payment-methods \
  -H "Authorization: Bearer $SK" -H "Content-Type: application/json" \
  -d '{"cardNumber":"4242424242424242","expMonth":12,"expYear":2030,"cvc":"123"}'

curl -s http://localhost:3002/api/v1/payment-intents \
  -H "Authorization: Bearer $SK" -H "Content-Type: application/json" \
  -H "Idempotency-Key: order-1042" \
  -d '{"amount":10000,"currency":"USD","customerId":"'$CUSTOMER'","paymentMethodId":"'$PM'"}'

curl -s -X POST http://localhost:3002/api/v1/payment-intents/$PI/confirm \
  -H "Authorization: Bearer $SK" -H "Content-Type: application/json" -d '{}'

# 2. Проверить баланс (комиссия уже вычтена)
curl -s http://localhost:3002/api/v1/wallets -H "Authorization: Bearer $SK"
```

Соглашения:

- **Auth** — JWT для дашборда, `sk_test_…` для серверных вызовов; merchant-scoped эндпоинты принимают оба варианта.
- **Idempotency** — заголовок `Idempotency-Key` на POST; повтор отдаёт сохранённый ответ с `Idempotent-Replayed: true`, другой payload → 422.
- **Пагинация** — `?page=&pageSize=` (макс. 100), в ответе блок `pagination`.
- **Ошибки** — всегда `{ "error": { "code", "message", "details?", "requestId?" } }`.
- **Деньги** — целые минорные единицы везде.

### Проверка подписи вебхука

```ts
import { createHmac, timingSafeEqual } from 'node:crypto';

function verify(secret: string, body: string, header: string): boolean {
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=')));
  if (Math.abs(Date.now() / 1000 - Number(parts.t)) > 300) return false;
  const expected = createHmac('sha256', secret).update(`${parts.t}.${body}`).digest('hex');
  return timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1));
}
```

## Структура проекта

```
src/
├── config/          env (zod), winston logger
├── infra/           prisma, redis, rabbitmq, mailer
├── middleware/      auth, validation, rate limit, idempotency, errors
├── modules/         feature-модули: controller → service → repository
│   ├── payment-intents/   + payment-processor.ts — клиринг
│   ├── wallets/           леджер под row-lock
│   ├── webhooks/          emit, sign, deliver, retry
│   └── …
├── queues/          контракты очередей + MessageBus
├── workers/         консьюмеры, планировщик, email-шаблоны
├── container.ts     composition root
├── app.ts           сборка Express
└── server.ts        старт + graceful shutdown
```

## Тесты

```bash
npm run test:unit           # money, auth, fraud, подписи, …
npm run test:integration    # реальные Postgres + Redis, HTTP через supertest
npm run test:coverage
```

Интеграционные тесты подменяют RabbitMQ in-memory шиной: можно confirm → «прогнать воркер» → проверить баланс. Покрыты: регистрация → verify → login → refresh → reuse detection; charge → settle → refund; checkout гостем; идемпотентность; изоляция данных мерчантов.

Перед интеграционными тестами нужны Postgres (`:5433`) и Redis:

```bash
docker compose up -d postgres redis
docker compose exec postgres createdb -U payforge payforge_test   # один раз
npm run test:integration
```

CI гоняет lint, format, typecheck, оба набора тестов и production build.

## Переменные окружения

| Переменная               | По умолчанию            | Назначение                          |
| ------------------------ | ----------------------- | ----------------------------------- |
| `PORT`                   | `3000`                  | Порт API внутри процесса            |
| `DATABASE_URL`           | —                       | Postgres (`localhost:5433` в Docker)|
| `REDIS_URL`              | —                       | Redis                               |
| `RABBITMQ_URL`           | —                       | AMQP                                |
| `JWT_ACCESS_SECRET`      | —                       | HS256, минимум 32 символа           |
| `JWT_ACCESS_TTL_SECONDS` | `900`                   | TTL access-токена                   |
| `REFRESH_TOKEN_TTL_DAYS` | `30`                    | TTL refresh / сессии                |
| `COOKIE_SECRET`          | —                       | cookie-parser, минимум 32 символа   |
| `SMTP_HOST` / `SMTP_PORT`| `localhost` / `1025`    | Почта (Mailpit в dev)               |
| `CORS_ORIGINS`           | —                       | Origins через запятую               |
| `DASHBOARD_URL`          | `http://localhost:5173` | База ссылок в письмах               |
| `TRUST_PROXY`            | `false`                 | `true` за reverse proxy             |

Полный список: [.env.example](.env.example).

## Важные решения в коде

- **Целочисленные деньги.** `BigInt` end-to-end; в JSON — `number` только на границе API (ниже 2^53). Комиссия округляется вверх.
- **Сначала леджер, потом баланс.** Баланс меняется только вместе с записью леджера, в одной транзакции, под `FOR UPDATE`. `entryKey` делает ретраи воркера идемпотентными.
- **Guarded transitions.** `UPDATE … WHERE status IN (…)` + проверка `count` — при гонке воркеров побеждает один.
- **Ротация refresh + reuse detection.** Каждый refresh сжигает токен; повтор burned-токена отзывает всю сессию. Уже выданные access-токены гасятся короткоживущим маркером в Redis.
- **Ретраи очереди ≠ ретраи вебхуков.** Транзиентные сбои консьюмера — retry-queue (TTL + DLX, макс. 5). Вебхуки планируются (1м/5м/30м/2ч), чтобы мёртвый endpoint не забивал очередь.
- **CSRF.** API на bearer-токенах; единственная cookie — refresh (`httpOnly`, `SameSite=Strict`, path `/api/v1/auth`).

## Что дальше

- Выплаты на банковские счета мерчантов (батчи, T+2)
- Мультивалютный FX со снимками курса
- Connect-подобные sub-merchant аккаунты
- Cursor-пагинация для больших коллекций
- Outbox для эмита вебхуков
- OpenTelemetry + Prometheus
- Отдельный tokenization-сервис для карт

## Лицензия

[MIT](LICENSE)
