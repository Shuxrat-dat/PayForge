import { execSync } from 'node:child_process';

import { PrismaClient } from '@prisma/client';
import { Redis } from 'ioredis';

const DEFAULT_TEST_DB = 'postgresql://payforge:payforge@localhost:5433/payforge_test?schema=public';
const DEFAULT_TEST_REDIS = 'redis://localhost:6379/1';

const PERMISSIONS = [
  { key: 'users:read', description: 'View platform users' },
  { key: 'users:manage', description: 'Suspend and reinstate users' },
  { key: 'merchants:read', description: 'View merchant accounts' },
  { key: 'merchants:manage', description: 'Approve and suspend merchants' },
  { key: 'disputes:manage', description: 'Open and resolve disputes' },
  { key: 'audit:read', description: 'Read audit logs' },
  { key: 'stats:read', description: 'View platform statistics' },
] as const;

const ROLES = [
  {
    name: 'admin',
    description: 'Platform administrator',
    permissions: PERMISSIONS.map((permission) => permission.key),
  },
  { name: 'merchant', description: 'Merchant account owner', permissions: [] as string[] },
  {
    name: 'support',
    description: 'Read-only support staff',
    permissions: ['users:read', 'merchants:read', 'audit:read'],
  },
] as const;

/**
 * Before integration tests:
 * 1. Sync Prisma schema into the test database
 * 2. Truncate tables and re-seed roles/permissions (register needs role "merchant")
 * 3. Flush Redis DB 1 so leftover rate-limit keys do not cause flaky 429s
 */
export default async function globalSetup(): Promise<void> {
  const databaseUrl = process.env.TEST_DATABASE_URL ?? DEFAULT_TEST_DB;
  const redisUrl = process.env.TEST_REDIS_URL ?? DEFAULT_TEST_REDIS;

  try {
    execSync('npx prisma db push --skip-generate --accept-data-loss', {
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'inherit',
    });
  } catch (error) {
    const hint =
      'Integration tests need Docker Postgres on host port 5433.\n' +
      'Run: docker compose up -d postgres redis\n' +
      'Then create the DB once: docker compose exec postgres createdb -U payforge payforge_test';
    console.error(`\n${hint}\n`);
    throw error;
  }

  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  try {
    const tables = await prisma.$queryRaw<{ tablename: string }[]>`
      SELECT tablename
      FROM pg_tables
      WHERE schemaname = 'public'
        AND tablename <> '_prisma_migrations'
    `;
    if (tables.length > 0) {
      const list = tables.map((row) => `"public"."${row.tablename}"`).join(', ');
      await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
    }
    await seedRoles(prisma);
  } finally {
    await prisma.$disconnect();
  }

  const redis = new Redis(redisUrl);
  await redis.flushdb();
  await redis.quit();
}

async function seedRoles(prisma: PrismaClient): Promise<void> {
  for (const permission of PERMISSIONS) {
    await prisma.permission.create({ data: { ...permission } });
  }
  for (const role of ROLES) {
    const created = await prisma.role.create({
      data: { name: role.name, description: role.description },
    });
    for (const key of role.permissions) {
      const permission = await prisma.permission.findUniqueOrThrow({ where: { key } });
      await prisma.rolePermission.create({
        data: { roleId: created.id, permissionId: permission.id },
      });
    }
  }
}
