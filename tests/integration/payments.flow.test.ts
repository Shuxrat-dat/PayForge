import supertest from 'supertest';

import { disconnectPrisma, prisma } from '@/infra/prisma';
import { redis } from '@/infra/redis';
import { QUEUES } from '@/queues/contracts';
import { calculateFee } from '@/shared/money';

import {
  createTestContext,
  drainPaymentJobs,
  onboardActiveMerchant,
  type MerchantFixture,
  type TestContext,
} from './helpers';

describe('payment lifecycle', () => {
  let ctx: TestContext;
  let merchant: MerchantFixture;
  let customerId: string;
  let cardId: string;

  beforeAll(async () => {
    ctx = createTestContext();
    merchant = await onboardActiveMerchant(ctx);

    const request = supertest(ctx.app);
    const customer = await request
      .post('/api/v1/customers')
      .set('authorization', `Bearer ${merchant.apiKey}`)
      .send({ email: 'buyer@example.com', name: 'Buyer' })
      .expect(201);
    customerId = customer.body.data.id;

    const card = await request
      .post(`/api/v1/customers/${customerId}/payment-methods`)
      .set('authorization', `Bearer ${merchant.apiKey}`)
      .send({ cardNumber: '4242424242424242', expMonth: 12, expYear: 2030, cvc: '123' })
      .expect(201);
    cardId = card.body.data.id;
    expect(card.body.data.brand).toBe('VISA');
    expect(card.body.data.last4).toBe('4242');
  });

  afterAll(async () => {
    await disconnectPrisma();
    await redis.quit();
  });

  it('settles a successful charge into the merchant wallet, minus the fee', async () => {
    const request = supertest(ctx.app);
    const amount = 10_000;

    const created = await request
      .post('/api/v1/payment-intents')
      .set('authorization', `Bearer ${merchant.apiKey}`)
      .send({ amount, currency: 'USD', customerId, paymentMethodId: cardId })
      .expect(201);
    const intentId = created.body.data.id as string;
    expect(created.body.data.status).toBe('REQUIRES_CONFIRMATION');

    const confirmed = await request
      .post(`/api/v1/payment-intents/${intentId}/confirm`)
      .set('authorization', `Bearer ${merchant.apiKey}`)
      .send({})
      .expect(200);
    expect(confirmed.body.data.status).toBe('PROCESSING');

    await drainPaymentJobs(ctx);

    const settled = await request
      .get(`/api/v1/payment-intents/${intentId}`)
      .set('authorization', `Bearer ${merchant.apiKey}`)
      .expect(200);
    expect(settled.body.data.status).toBe('SUCCEEDED');

    const expectedFee = Number(calculateFee(BigInt(amount), 250));
    const wallets = await request
      .get('/api/v1/wallets')
      .set('authorization', `Bearer ${merchant.apiKey}`)
      .expect(200);
    const usd = (wallets.body.data as { currency: string; available: number }[]).find(
      (wallet) => wallet.currency === 'USD',
    );
    expect(usd?.available).toBe(amount - expectedFee);

    const transactions = await request
      .get('/api/v1/transactions?type=CHARGE')
      .set('authorization', `Bearer ${merchant.apiKey}`)
      .expect(200);
    expect(transactions.body.data[0]).toMatchObject({
      type: 'CHARGE',
      status: 'SUCCEEDED',
      amount,
      feeAmount: expectedFee,
      netAmount: amount - expectedFee,
    });

    const events = await prisma.webhookEvent.findMany({
      where: { merchantId: merchant.merchantId, type: 'payment_intent.succeeded' },
    });
    expect(events.length).toBeGreaterThan(0);
  });

  it('marks a declined card as FAILED with the network error code', async () => {
    const request = supertest(ctx.app);

    const declineCard = await request
      .post(`/api/v1/customers/${customerId}/payment-methods`)
      .set('authorization', `Bearer ${merchant.apiKey}`)
      .send({ cardNumber: '4000000000000002', expMonth: 12, expYear: 2030, cvc: '123' })
      .expect(201);

    const created = await request
      .post('/api/v1/payment-intents')
      .set('authorization', `Bearer ${merchant.apiKey}`)
      .send({
        amount: 5000,
        currency: 'USD',
        customerId,
        paymentMethodId: declineCard.body.data.id,
      })
      .expect(201);
    const intentId = created.body.data.id as string;

    await request
      .post(`/api/v1/payment-intents/${intentId}/confirm`)
      .set('authorization', `Bearer ${merchant.apiKey}`)
      .send({})
      .expect(200);
    await drainPaymentJobs(ctx);

    const failed = await request
      .get(`/api/v1/payment-intents/${intentId}`)
      .set('authorization', `Bearer ${merchant.apiKey}`)
      .expect(200);
    expect(failed.body.data.status).toBe('FAILED');
    expect(failed.body.data.lastError.code).toBe('card_declined');
  });

  it('refunds a settled payment back out of the wallet', async () => {
    const request = supertest(ctx.app);
    const amount = 8000;

    const created = await request
      .post('/api/v1/payment-intents')
      .set('authorization', `Bearer ${merchant.apiKey}`)
      .send({ amount, currency: 'USD', customerId, paymentMethodId: cardId })
      .expect(201);
    const intentId = created.body.data.id as string;
    await request
      .post(`/api/v1/payment-intents/${intentId}/confirm`)
      .set('authorization', `Bearer ${merchant.apiKey}`)
      .send({})
      .expect(200);
    await drainPaymentJobs(ctx);

    const before = await request
      .get('/api/v1/wallets')
      .set('authorization', `Bearer ${merchant.apiKey}`)
      .expect(200);
    const beforeAvailable = (before.body.data as { currency: string; available: number }[]).find(
      (wallet) => wallet.currency === 'USD',
    )!.available;

    const refund = await request
      .post('/api/v1/refunds')
      .set('authorization', `Bearer ${merchant.apiKey}`)
      .send({ paymentIntentId: intentId, amount: 3000 })
      .expect(201);
    expect(refund.body.data.status).toBe('PENDING');

    await drainPaymentJobs(ctx);

    const settledRefund = await request
      .get(`/api/v1/refunds/${refund.body.data.id}`)
      .set('authorization', `Bearer ${merchant.apiKey}`)
      .expect(200);
    expect(settledRefund.body.data.status).toBe('SUCCEEDED');

    const after = await request
      .get('/api/v1/wallets')
      .set('authorization', `Bearer ${merchant.apiKey}`)
      .expect(200);
    const afterAvailable = (after.body.data as { currency: string; available: number }[]).find(
      (wallet) => wallet.currency === 'USD',
    )!.available;
    expect(afterAvailable).toBe(beforeAvailable - 3000);

    // Over-refunding the remainder is rejected.
    await request
      .post('/api/v1/refunds')
      .set('authorization', `Bearer ${merchant.apiKey}`)
      .send({ paymentIntentId: intentId, amount: amount })
      .expect(422);
  });

  it('scopes resources to the owning merchant', async () => {
    const request = supertest(ctx.app);
    const other = await onboardActiveMerchant(ctx);

    const list = await request
      .get('/api/v1/customers')
      .set('authorization', `Bearer ${other.apiKey}`)
      .expect(200);
    expect(list.body.data).toHaveLength(0);

    await request
      .get(`/api/v1/customers/${customerId}`)
      .set('authorization', `Bearer ${other.apiKey}`)
      .expect(404);
  });

  it('rejects requests without a usable API key', async () => {
    const request = supertest(ctx.app);
    await request.get('/api/v1/payment-intents').expect(401);
    await request
      .get('/api/v1/payment-intents')
      .set('authorization', 'Bearer sk_test_definitely_not_real_0000')
      .expect(401);
  });

  it('processes checkout end to end via the public endpoints', async () => {
    const request = supertest(ctx.app);

    const session = await request
      .post('/api/v1/checkout/sessions')
      .set('authorization', `Bearer ${merchant.apiKey}`)
      .send({
        currency: 'USD',
        successUrl: 'https://shop.example.com/success',
        cancelUrl: 'https://shop.example.com/cancel',
        lineItems: [{ name: 'Sticker pack', unitAmount: 1500, quantity: 2 }],
      })
      .expect(201);
    const sessionId = session.body.data.id as string;
    expect(session.body.data.amountTotal).toBe(3000);

    const publicView = await request.get(`/api/v1/checkout/public/${sessionId}`).expect(200);
    expect(publicView.body.data.merchantName).toBe('Integration Store');

    await request
      .post(`/api/v1/checkout/public/${sessionId}/complete`)
      .send({
        cardNumber: '4242424242424242',
        expMonth: 11,
        expYear: 2031,
        cvc: '456',
        email: 'guest@example.com',
        name: 'Guest Buyer',
      })
      .expect(202);

    await drainPaymentJobs(ctx);

    const completed = await request.get(`/api/v1/checkout/public/${sessionId}`).expect(200);
    expect(completed.body.data.status).toBe('COMPLETE');
    expect(completed.body.data.payment.status).toBe('SUCCEEDED');

    const guest = await prisma.customer.findFirst({
      where: { merchantId: merchant.merchantId, email: 'guest@example.com' },
    });
    expect(guest).not.toBeNull();

    const completedEvents = ctx.bus.peek(QUEUES.webhookDelivery);
    void completedEvents;
    const events = await prisma.webhookEvent.findMany({
      where: { merchantId: merchant.merchantId, type: 'checkout.session.completed' },
    });
    expect(events.length).toBe(1);
  });
});
