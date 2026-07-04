import { execSync } from 'node:child_process';

import { Redis } from 'ioredis';

// Runs once before the integration project: sync the schema into the test
// database and wipe test-scoped Redis state (rate limit counters survive
// between runs otherwise and produce spurious 429s).
export default async function globalSetup(): Promise<void> {
  const databaseUrl =
    process.env.TEST_DATABASE_URL ??
    'postgresql://payforge:payforge@localhost:5432/payforge_test?schema=public';
  const redisUrl = process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/1';

  execSync('npx prisma db push --force-reset --skip-generate', {
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: 'inherit',
  });

  const redis = new Redis(redisUrl);
  await redis.flushdb();
  await redis.quit();
}
