import supertest from 'supertest';

import { disconnectPrisma } from '@/infra/prisma';
import { redis } from '@/infra/redis';

import { createTestContext, type TestContext } from './helpers';

describe('health endpoints', () => {
  let ctx: TestContext;

  beforeAll(() => {
    ctx = createTestContext();
  });

  afterAll(async () => {
    await disconnectPrisma();
    await redis.quit();
  });

  it('liveness always answers', async () => {
    const response = await supertest(ctx.app).get('/health/live').expect(200);
    expect(response.body.status).toBe('ok');
  });

  it('readiness reports each dependency', async () => {
    const response = await supertest(ctx.app).get('/health/ready');
    // RabbitMQ is intentionally not connected in the test environment,
    // so readiness must degrade rather than lie.
    expect(response.status).toBe(503);
    expect(response.body.components).toMatchObject({
      postgres: 'up',
      redis: 'up',
      rabbitmq: 'down',
    });
  });

  it('unknown routes return a structured 404', async () => {
    const response = await supertest(ctx.app).get('/api/v1/nope').expect(404);
    expect(response.body.error.code).toBe('resource_missing');
  });
});
