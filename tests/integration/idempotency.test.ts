import supertest from 'supertest';

import { disconnectPrisma } from '@/infra/prisma';
import { redis } from '@/infra/redis';
import { randomAlphanumeric } from '@/shared/ids';

import {
  createTestContext,
  onboardActiveMerchant,
  type MerchantFixture,
  type TestContext,
} from './helpers';

describe('idempotency keys', () => {
  let ctx: TestContext;
  let merchant: MerchantFixture;

  beforeAll(async () => {
    ctx = createTestContext();
    merchant = await onboardActiveMerchant(ctx);
  });

  afterAll(async () => {
    await disconnectPrisma();
    await redis.quit();
  });

  it('replays the stored response for a repeated request', async () => {
    const request = supertest(ctx.app);
    const key = `test-${randomAlphanumeric(16)}`;
    const body = { email: 'idem@example.com', name: 'Idempotent Customer' };

    const first = await request
      .post('/api/v1/customers')
      .set('authorization', `Bearer ${merchant.apiKey}`)
      .set('idempotency-key', key)
      .send(body)
      .expect(201);

    const second = await request
      .post('/api/v1/customers')
      .set('authorization', `Bearer ${merchant.apiKey}`)
      .set('idempotency-key', key)
      .send(body)
      .expect(201);

    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.body.data.id).toBe(first.body.data.id);

    // Exactly one customer was created despite two requests.
    const list = await request
      .get('/api/v1/customers?email=idem@example.com')
      .set('authorization', `Bearer ${merchant.apiKey}`)
      .expect(200);
    expect(list.body.pagination.total).toBe(1);
  });

  it('rejects reusing a key with a different payload', async () => {
    const request = supertest(ctx.app);
    const key = `test-${randomAlphanumeric(16)}`;

    await request
      .post('/api/v1/customers')
      .set('authorization', `Bearer ${merchant.apiKey}`)
      .set('idempotency-key', key)
      .send({ email: 'first@example.com' })
      .expect(201);

    const conflict = await request
      .post('/api/v1/customers')
      .set('authorization', `Bearer ${merchant.apiKey}`)
      .set('idempotency-key', key)
      .send({ email: 'second@example.com' })
      .expect(422);
    expect(conflict.body.error.code).toBe('idempotency_key_reused');
  });

  it('scopes keys per merchant', async () => {
    const request = supertest(ctx.app);
    const other = await onboardActiveMerchant(ctx);
    const key = `test-${randomAlphanumeric(16)}`;
    const body = { email: 'scoped@example.com' };

    const first = await request
      .post('/api/v1/customers')
      .set('authorization', `Bearer ${merchant.apiKey}`)
      .set('idempotency-key', key)
      .send(body)
      .expect(201);

    // Same key, different merchant: a brand-new resource, not a replay.
    const second = await request
      .post('/api/v1/customers')
      .set('authorization', `Bearer ${other.apiKey}`)
      .set('idempotency-key', key)
      .send(body)
      .expect(201);

    expect(second.headers['idempotent-replayed']).toBeUndefined();
    expect(second.body.data.id).not.toBe(first.body.data.id);
  });
});
