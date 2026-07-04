import { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import { createHash, randomBytes } from 'node:crypto';

const prisma = new PrismaClient();

const PERMISSIONS: { key: string; description: string }[] = [
  { key: 'users:read', description: 'View platform users' },
  { key: 'users:manage', description: 'Suspend and reinstate users' },
  { key: 'merchants:read', description: 'View merchant accounts' },
  { key: 'merchants:manage', description: 'Approve and suspend merchants' },
  { key: 'disputes:manage', description: 'Open and resolve disputes' },
  { key: 'audit:read', description: 'Read audit logs' },
  { key: 'stats:read', description: 'View platform statistics' },
];

const ROLES: { name: string; description: string; permissions: string[] }[] = [
  {
    name: 'admin',
    description: 'Platform administrator',
    permissions: PERMISSIONS.map((permission) => permission.key),
  },
  {
    name: 'merchant',
    description: 'Merchant account owner',
    permissions: [],
  },
  {
    name: 'support',
    description: 'Read-only support staff',
    permissions: ['users:read', 'merchants:read', 'audit:read'],
  },
];

function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

function randomKey(prefix: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let body = '';
  while (body.length < 32) {
    for (const byte of randomBytes(32)) {
      if (byte < 248 && body.length < 32) {
        body += alphabet[byte % 62];
      }
    }
  }
  return `${prefix}${body}`;
}

async function hash(password: string): Promise<string> {
  return argon2.hash(password, { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2 });
}

async function seedRoles(): Promise<void> {
  for (const permission of PERMISSIONS) {
    await prisma.permission.upsert({
      where: { key: permission.key },
      update: { description: permission.description },
      create: permission,
    });
  }
  for (const role of ROLES) {
    const created = await prisma.role.upsert({
      where: { name: role.name },
      update: { description: role.description },
      create: { name: role.name, description: role.description },
    });
    for (const key of role.permissions) {
      const permission = await prisma.permission.findUniqueOrThrow({ where: { key } });
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: created.id, permissionId: permission.id } },
        update: {},
        create: { roleId: created.id, permissionId: permission.id },
      });
    }
  }
}

async function seedAdmin(): Promise<void> {
  const email = 'admin@payforge.dev';
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    return;
  }
  await prisma.user.create({
    data: {
      email,
      passwordHash: await hash('admin-payforge-2026'),
      firstName: 'Platform',
      lastName: 'Admin',
      emailVerifiedAt: new Date(),
      roles: { create: { role: { connect: { name: 'admin' } } } },
    },
  });
  console.log('created admin@payforge.dev (password: admin-payforge-2026)');
}

async function seedDemoMerchant(): Promise<void> {
  const email = 'demo@payforge.dev';
  let owner = await prisma.user.findUnique({ where: { email } });
  if (!owner) {
    owner = await prisma.user.create({
      data: {
        email,
        passwordHash: await hash('demo-payforge-2026'),
        firstName: 'Demo',
        lastName: 'Merchant',
        emailVerifiedAt: new Date(),
        roles: { create: { role: { connect: { name: 'merchant' } } } },
      },
    });
    console.log('created demo@payforge.dev (password: demo-payforge-2026)');
  }

  let merchant = await prisma.merchant.findUnique({ where: { ownerId: owner.id } });
  if (!merchant) {
    merchant = await prisma.merchant.create({
      data: {
        publicId: `mch_${randomKey('').slice(0, 24)}`,
        ownerId: owner.id,
        businessName: 'Demo Store',
        country: 'US',
        defaultCurrency: 'USD',
        status: 'ACTIVE',
        statementDescriptor: 'DEMO STORE',
        websiteUrl: 'https://demo.payforge.dev',
      },
    });
  }

  const hasKey = await prisma.apiKey.findFirst({
    where: { merchantId: merchant.id, revokedAt: null, type: 'SECRET' },
  });
  if (!hasKey) {
    const rawKey = randomKey('sk_test_');
    await prisma.apiKey.create({
      data: {
        merchantId: merchant.id,
        name: 'Seed key',
        type: 'SECRET',
        prefix: rawKey.slice(0, 12),
        keyHash: sha256(rawKey),
        last4: rawKey.slice(-4),
        createdBy: owner.id,
      },
    });
    console.log(`created secret API key for Demo Store: ${rawKey}`);
    console.log('(store it now — only the hash is persisted)');
  }

  const hasPlan = await prisma.plan.findFirst({ where: { merchantId: merchant.id } });
  if (!hasPlan) {
    await prisma.plan.create({
      data: {
        publicId: `plan_${randomKey('').slice(0, 24)}`,
        merchantId: merchant.id,
        name: 'Pro Monthly',
        description: 'Demo subscription plan',
        amount: 2900n,
        currency: 'USD',
        interval: 'MONTH',
        trialPeriodDays: 7,
      },
    });
  }

  const hasCustomer = await prisma.customer.findFirst({ where: { merchantId: merchant.id } });
  if (!hasCustomer) {
    const customer = await prisma.customer.create({
      data: {
        publicId: `cus_${randomKey('').slice(0, 24)}`,
        merchantId: merchant.id,
        email: 'customer@example.com',
        name: 'Ada Lovelace',
        description: 'Seeded demo customer',
      },
    });
    await prisma.paymentMethod.create({
      data: {
        publicId: `pm_${randomKey('').slice(0, 24)}`,
        customerId: customer.id,
        brand: 'VISA',
        last4: '4242',
        expMonth: 12,
        expYear: 2030,
        fingerprint: sha256('4242424242424242'),
        isDefault: true,
      },
    });
  }
}

async function main(): Promise<void> {
  await seedRoles();
  await seedAdmin();
  await seedDemoMerchant();
  console.log('seed complete');
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
