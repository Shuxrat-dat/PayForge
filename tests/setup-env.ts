process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'error';
process.env.API_BASE_URL ??= 'http://localhost:3002';
process.env.DASHBOARD_URL ??= 'http://localhost:5173';

process.env.JWT_ACCESS_SECRET ??= 'test-jwt-secret-0123456789abcdef0123456789abcdef';
process.env.COOKIE_SECRET ??= 'test-cookie-secret-0123456789abcdef0123456789ab';

// Same host port as docker-compose (5433), so a local Postgres on 5432 does not steal the connection.
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgresql://payforge:payforge@localhost:5433/payforge_test?schema=public';
process.env.REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/1';
process.env.RABBITMQ_URL ??= 'amqp://payforge:payforge@localhost:5672';
