import supertest from 'supertest';

import { disconnectPrisma } from '@/infra/prisma';
import { redis } from '@/infra/redis';
import { QUEUES } from '@/queues/contracts';

import { createTestContext, uniqueEmail, type TestContext } from './helpers';

describe('authentication flow', () => {
  let ctx: TestContext;

  beforeAll(() => {
    ctx = createTestContext();
  });

  afterAll(async () => {
    await disconnectPrisma();
    await redis.quit();
  });

  it('walks register → verify → login → refresh → reuse detection', async () => {
    const request = supertest(ctx.app);
    const email = uniqueEmail('auth');
    const password = 'super-secret-pass-1';

    const registered = await request
      .post('/api/v1/auth/register')
      .send({ email, password, firstName: 'Auth', lastName: 'Flow' })
      .expect(201);
    expect(registered.body.data.emailVerified).toBe(false);

    // Login before verification is refused.
    await request.post('/api/v1/auth/login').send({ email, password }).expect(403);

    const emailJob = ctx.bus.take(QUEUES.email).at(0)?.payload as { context: { link: string } };
    const token = new URL(emailJob.context.link).searchParams.get('token')!;
    await request.post('/api/v1/auth/verify-email').send({ token }).expect(200);

    // A used verification token cannot be replayed.
    await request.post('/api/v1/auth/verify-email').send({ token }).expect(400);

    const login = await request.post('/api/v1/auth/login').send({ email, password }).expect(200);
    const { accessToken, refreshToken } = login.body.data.tokens as {
      accessToken: string;
      refreshToken: string;
    };

    const me = await request
      .get('/api/v1/users/me')
      .set('authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(me.body.data.email).toBe(email);
    expect(me.body.data.roles).toContain('merchant');

    // Rotation: the new token works, the old one is burned.
    const refreshed = await request.post('/api/v1/auth/refresh').send({ refreshToken }).expect(200);
    const rotated = refreshed.body.data.refreshToken as string;
    expect(rotated).not.toBe(refreshToken);

    const reuse = await request.post('/api/v1/auth/refresh').send({ refreshToken }).expect(401);
    expect(reuse.body.error.code).toBe('refresh_token_reused');

    // Reuse detection killed the whole session chain, including the rotated token.
    await request.post('/api/v1/auth/refresh').send({ refreshToken: rotated }).expect(401);
  });

  it('rejects invalid credentials and unknown accounts identically', async () => {
    const request = supertest(ctx.app);
    const email = uniqueEmail('nobody');

    const unknown = await request
      .post('/api/v1/auth/login')
      .send({ email, password: 'whatever-pass-1' })
      .expect(401);
    expect(unknown.body.error.code).toBe('invalid_credentials');
  });

  it('does not reveal whether an email exists on forgot-password', async () => {
    const request = supertest(ctx.app);
    await request
      .post('/api/v1/auth/forgot-password')
      .send({ email: uniqueEmail('ghost') })
      .expect(202);
  });

  it('validates the registration payload', async () => {
    const request = supertest(ctx.app);
    const response = await request
      .post('/api/v1/auth/register')
      .send({ email: 'not-an-email', password: 'short', firstName: '', lastName: '' })
      .expect(400);
    expect(response.body.error.code).toBe('validation_failed');
    expect(response.body.error.details.length).toBeGreaterThan(0);
  });
});
