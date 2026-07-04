jest.mock('@/infra/redis', () => ({
  redis: {
    incr: jest.fn(),
    expire: jest.fn().mockResolvedValue(1),
  },
}));

import {
  type Customer,
  type Merchant,
  type PaymentIntent,
  type PaymentMethod,
} from '@prisma/client';

import { redis } from '@/infra/redis';
import { type FraudRepository } from '@/modules/fraud/fraud.repository';
import { FraudService } from '@/modules/fraud/fraud.service';
import { type PaymentMethodRepository } from '@/modules/payment-methods/payment-method.repository';

const mockIncr = redis.incr as jest.Mock;

function makeMerchant(): Merchant {
  return {
    id: 'm_1',
    publicId: 'mch_1',
    ownerId: 'u_1',
    businessName: 'Shop',
    country: 'US',
    defaultCurrency: 'USD',
    status: 'ACTIVE',
    statementDescriptor: null,
    websiteUrl: null,
    feeBps: 250,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function makeIntent(overrides: Partial<PaymentIntent> = {}): PaymentIntent {
  return {
    id: 'pi_int_1',
    publicId: 'pi_1',
    merchantId: 'm_1',
    customerId: null,
    paymentMethodId: 'pm_int_1',
    amount: 5000n,
    currency: 'USD',
    status: 'REQUIRES_CONFIRMATION',
    clientSecret: 'pi_1_secret_x',
    description: null,
    statementDescriptor: null,
    metadata: null,
    lastErrorCode: null,
    lastErrorMessage: null,
    canceledAt: null,
    succeededAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makePaymentMethod(): PaymentMethod {
  return {
    id: 'pm_int_1',
    publicId: 'pm_1',
    customerId: 'c_1',
    type: 'CARD',
    brand: 'VISA',
    last4: '4242',
    expMonth: 12,
    expYear: 2030,
    fingerprint: 'fp_1',
    isDefault: true,
    detachedAt: null,
    createdAt: new Date(),
  };
}

interface Setup {
  service: FraudService;
  created: { score: number; verdict: string }[];
  cardholders: jest.Mock;
}

function setup(): Setup {
  const created: Setup['created'] = [];
  const repository = {
    create: jest.fn().mockImplementation((data: { score: number; verdict: string }) => {
      created.push({ score: data.score, verdict: data.verdict });
      return Promise.resolve(data);
    }),
    list: jest.fn(),
  } as unknown as FraudRepository;

  const cardholders = jest.fn().mockResolvedValue(1);
  const paymentMethods = {
    countCustomersUsingFingerprint: cardholders,
  } as unknown as PaymentMethodRepository;

  return { service: new FraudService(repository, paymentMethods), created, cardholders };
}

describe('FraudService.assess', () => {
  beforeEach(() => {
    mockIncr.mockResolvedValue(1);
  });

  it('allows an ordinary payment', async () => {
    const { service, created } = setup();
    const result = await service.assess({
      merchant: makeMerchant(),
      paymentIntent: makeIntent(),
      paymentMethod: makePaymentMethod(),
    });

    expect(result.verdict).toBe('ALLOW');
    expect(result.score).toBe(0);
    expect(result.signals).toHaveLength(0);
    expect(created).toHaveLength(1);
  });

  it('blocks when velocity, amount and card sharing stack up', async () => {
    const { service, cardholders } = setup();
    mockIncr.mockResolvedValue(9);
    cardholders.mockResolvedValue(4);

    const result = await service.assess({
      merchant: makeMerchant(),
      paymentIntent: makeIntent({ amount: 600_000n }),
      paymentMethod: makePaymentMethod(),
    });

    expect(result.verdict).toBe('BLOCK');
    expect(result.score).toBeGreaterThanOrEqual(70);
    expect(result.signals.map((signal) => signal.rule)).toEqual(
      expect.arrayContaining(['card_velocity', 'large_amount', 'card_shared_across_customers']),
    );
  });

  it('flags mid-risk payments for review without blocking', async () => {
    const { service } = setup();
    const brandNewCustomer = {
      id: 'c_1',
      createdAt: new Date(),
    } as Customer;

    const result = await service.assess({
      merchant: makeMerchant(),
      paymentIntent: makeIntent({ amount: 600_000n, currency: 'EUR' }),
      paymentMethod: makePaymentMethod(),
      customer: brandNewCustomer,
    });

    // large_amount (25) + cross_currency (10) + new_customer_high_amount (15) = 50
    expect(result.verdict).toBe('REVIEW');
    expect(result.score).toBe(50);
  });

  it('caps the score at 100', async () => {
    const { service, cardholders } = setup();
    mockIncr.mockResolvedValue(50);
    cardholders.mockResolvedValue(10);

    const result = await service.assess({
      merchant: makeMerchant(),
      paymentIntent: makeIntent({ amount: 999_999n, currency: 'EUR' }),
      paymentMethod: makePaymentMethod(),
      customer: { id: 'c_1', createdAt: new Date() } as Customer,
    });

    expect(result.score).toBeLessThanOrEqual(100);
    expect(result.verdict).toBe('BLOCK');
  });
});
