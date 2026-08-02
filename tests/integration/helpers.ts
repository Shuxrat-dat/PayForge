import { type Express } from 'express';
import supertest from 'supertest';

import { createApp } from '@/app';
import { buildContainer, type Container } from '@/container';
import {
  QUEUES,
  type MessageBus,
  type PaymentJob,
  type QueueName,
  type QueuePayloads,
} from '@/queues/contracts';
import { randomAlphanumeric } from '@/shared/ids';

export interface PublishedMessage {
  queue: QueueName;
  payload: unknown;
}

// In integration tests RabbitMQ is replaced by an in-memory bus: publishes
// are recorded, and the test decides when the "worker" runs by draining.
export class FakeBus implements MessageBus {
  readonly messages: PublishedMessage[] = [];

  async publish<Q extends QueueName>(queue: Q, payload: QueuePayloads[Q]): Promise<void> {
    this.messages.push({ queue, payload });
  }

  take(queue: QueueName): PublishedMessage[] {
    const taken = this.messages.filter((message) => message.queue === queue);
    for (const message of taken) {
      this.messages.splice(this.messages.indexOf(message), 1);
    }
    return taken;
  }

  peek(queue: QueueName): PublishedMessage[] {
    return this.messages.filter((message) => message.queue === queue);
  }
}

export interface TestContext {
  app: Express;
  container: Container;
  bus: FakeBus;
}

export function createTestContext(): TestContext {
  const bus = new FakeBus();
  const container = buildContainer(bus);
  const app = createApp(container);
  return { app, container, bus };
}

// Mirrors the payment consumer's dispatch, executed synchronously so tests
// control exactly when async settlement happens.
export async function drainPaymentJobs(ctx: TestContext): Promise<number> {
  let processed = 0;
  for (;;) {
    const jobs = ctx.bus.take(QUEUES.paymentProcessing);
    if (jobs.length === 0) {
      return processed;
    }
    for (const job of jobs) {
      const payload = job.payload as PaymentJob;
      switch (payload.kind) {
        case 'process_payment_intent':
          await ctx.container.paymentProcessor.processPaymentIntent(payload.paymentIntentId);
          break;
        case 'process_refund':
          await ctx.container.refundService.processRefund(payload.refundId);
          break;
        case 'pay_invoice':
          await ctx.container.invoiceService.chargeInvoice(payload.invoiceId);
          break;
      }
      processed += 1;
    }
  }
}

export function uniqueEmail(prefix: string): string {
  return `${prefix}-${randomAlphanumeric(10).toLowerCase()}@test.payforge.dev`;
}

export interface MerchantFixture {
  accessToken: string;
  apiKey: string;
  merchantId: string;
  userId: string;
}

// Full onboarding through the public API, with the two steps a human
// cannot do over HTTP (email verification link, admin approval) pulled
// from the fake bus and the database.
export async function onboardActiveMerchant(ctx: TestContext): Promise<MerchantFixture> {
  const { prisma } = await import('@/infra/prisma');
  const request = supertest(ctx.app);
  const email = uniqueEmail('owner');
  const password = 'integration-pass-1';

  await request
    .post('/api/v1/auth/register')
    .send({ email, password, firstName: 'Test', lastName: 'Owner' })
    .expect(201);

  const emailJobs = ctx.bus.take(QUEUES.email);
  const verification = emailJobs.find((job) => {
    const payload = job.payload as { template?: string; context?: { link?: string } };
    return payload.template === 'verify-email' && typeof payload.context?.link === 'string';
  })?.payload as { context: { link: string } } | undefined;

  if (!verification?.context.link) {
    throw new Error('Expected verify-email job with a link after register');
  }

  const token = new URL(verification.context.link).searchParams.get('token');
  if (!token) {
    throw new Error(`Verification link is missing a token: ${verification.context.link}`);
  }
  await request.post('/api/v1/auth/verify-email').send({ token }).expect(200);

  const login = await request.post('/api/v1/auth/login').send({ email, password }).expect(200);
  const accessToken = (login.body as { data: { tokens: { accessToken: string } } }).data.tokens
    .accessToken;

  await request
    .post('/api/v1/merchants')
    .set('authorization', `Bearer ${accessToken}`)
    .send({ businessName: 'Integration Store', country: 'US', defaultCurrency: 'USD' })
    .expect(201);

  const user = await prisma.user.findUniqueOrThrow({
    where: { email },
    include: { merchant: true },
  });
  await prisma.merchant.update({ where: { id: user.merchant!.id }, data: { status: 'ACTIVE' } });

  const keyResponse = await request
    .post('/api/v1/api-keys')
    .set('authorization', `Bearer ${accessToken}`)
    .send({ name: 'Test key', type: 'SECRET' })
    .expect(201);
  const apiKey = (keyResponse.body as { data: { key: string } }).data.key;

  return { accessToken, apiKey, merchantId: user.merchant!.id, userId: user.id };
}
