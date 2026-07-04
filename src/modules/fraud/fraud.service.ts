import {
  type Customer,
  type FraudVerdict,
  type Merchant,
  type PaymentIntent,
  type PaymentMethod,
} from '@prisma/client';

import { redis } from '@/infra/redis';
import { type Paginated, paginated, type PageParams } from '@/shared/pagination';

import { type PaymentMethodRepository } from '../payment-methods/payment-method.repository';

import { type FraudRepository } from './fraud.repository';

const VELOCITY_WINDOW_SECONDS = 3600;
const VELOCITY_THRESHOLD = 5;
const LARGE_AMOUNT = 500_000n;
const NEW_CUSTOMER_AMOUNT = 100_000n;
const NEW_CUSTOMER_AGE_MS = 60 * 60 * 1000;
const BLOCK_THRESHOLD = 70;
const REVIEW_THRESHOLD = 40;

interface FraudSignal {
  rule: string;
  weight: number;
  detail: string;
}

export interface FraudInput {
  merchant: Merchant;
  paymentIntent: PaymentIntent;
  paymentMethod: PaymentMethod;
  customer?: Customer | null;
}

export interface FraudResult {
  verdict: FraudVerdict;
  score: number;
  signals: FraudSignal[];
}

export class FraudService {
  constructor(
    private readonly repository: FraudRepository,
    private readonly paymentMethods: PaymentMethodRepository,
  ) {}

  async assess(input: FraudInput): Promise<FraudResult> {
    const signals: FraudSignal[] = [];
    const { merchant, paymentIntent, paymentMethod, customer } = input;

    const attempts = await this.bumpVelocity(paymentMethod.fingerprint);
    if (attempts > VELOCITY_THRESHOLD) {
      signals.push({
        rule: 'card_velocity',
        weight: 30,
        detail: `${attempts} charge attempts with this card in the last hour`,
      });
    }

    if (paymentIntent.amount >= LARGE_AMOUNT) {
      signals.push({
        rule: 'large_amount',
        weight: 25,
        detail: `Amount ${paymentIntent.amount} exceeds the large-charge threshold`,
      });
    }

    const cardholders = await this.paymentMethods.countCustomersUsingFingerprint(
      merchant.id,
      paymentMethod.fingerprint,
    );
    if (cardholders >= 3) {
      signals.push({
        rule: 'card_shared_across_customers',
        weight: 20,
        detail: `Card fingerprint is attached to ${cardholders} different customers`,
      });
    }

    if (paymentIntent.currency !== merchant.defaultCurrency) {
      signals.push({
        rule: 'cross_currency',
        weight: 10,
        detail: `Charge currency ${paymentIntent.currency} differs from merchant default ${merchant.defaultCurrency}`,
      });
    }

    if (
      customer &&
      Date.now() - customer.createdAt.getTime() < NEW_CUSTOMER_AGE_MS &&
      paymentIntent.amount >= NEW_CUSTOMER_AMOUNT
    ) {
      signals.push({
        rule: 'new_customer_high_amount',
        weight: 15,
        detail: 'High-value charge from a customer created less than an hour ago',
      });
    }

    const score = Math.min(
      100,
      signals.reduce((sum, signal) => sum + signal.weight, 0),
    );
    const verdict: FraudVerdict =
      score >= BLOCK_THRESHOLD ? 'BLOCK' : score >= REVIEW_THRESHOLD ? 'REVIEW' : 'ALLOW';

    await this.repository.create({
      paymentIntentId: paymentIntent.id,
      merchantId: merchant.id,
      score,
      verdict,
      signals: signals as unknown as object[],
    });

    return { verdict, score, signals };
  }

  async list(
    merchantId: string,
    verdict: FraudVerdict | undefined,
    page: PageParams,
  ): Promise<Paginated<FraudAssessmentView>> {
    const { rows, total } = await this.repository.list(merchantId, verdict, page);
    return paginated(
      rows.map((row) => ({
        id: row.id,
        paymentIntentId: row.paymentIntent.publicId,
        score: row.score,
        verdict: row.verdict,
        signals: row.signals,
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page,
    );
  }

  private async bumpVelocity(fingerprint: string): Promise<number> {
    const key = `fraud:velocity:${fingerprint}`;
    const count = await redis.incr(key);
    if (count === 1) {
      await redis.expire(key, VELOCITY_WINDOW_SECONDS);
    }
    return count;
  }
}

export interface FraudAssessmentView {
  id: string;
  paymentIntentId: string;
  score: number;
  verdict: string;
  signals: unknown;
  createdAt: string;
}
