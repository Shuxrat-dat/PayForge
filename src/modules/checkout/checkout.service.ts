import { type CheckoutSessionStatus } from '@prisma/client';

import { prisma } from '@/infra/prisma';
import { QUEUES, type MessageBus } from '@/queues/contracts';
import { type AttachCardInput } from '../payment-methods/payment-method.service';
import { NotFoundError, UnprocessableError } from '@/shared/errors';
import { generateClientSecret, generateId, ID_PREFIX } from '@/shared/ids';
import { assertChargeableAmount, normalizeCurrency } from '@/shared/money';
import { type Paginated, paginated, type PageParams } from '@/shared/pagination';

import { type CustomerService } from '../customers/customer.service';
import { type FraudService } from '../fraud/fraud.service';
import { type MerchantService } from '../merchants/merchant.service';
import { type PaymentIntentRepository } from '../payment-intents/payment-intent.repository';
import { type PaymentMethodService } from '../payment-methods/payment-method.service';
import { type WebhookService } from '../webhooks/webhook.service';

import { type CheckoutRepository, type CheckoutSessionWithRefs } from './checkout.repository';

const DEFAULT_EXPIRY_MINUTES = 30;
const MAX_EXPIRY_MINUTES = 24 * 60;

export interface CreateCheckoutSessionInput {
  currency: string;
  successUrl: string;
  cancelUrl: string;
  customerId?: string;
  customerEmail?: string;
  expiresInMinutes?: number;
  metadata?: Record<string, unknown>;
  lineItems: { name: string; description?: string; unitAmount: bigint; quantity: number }[];
}

export interface CompleteCheckoutInput extends Omit<AttachCardInput, 'setDefault'> {
  email?: string;
  name?: string;
}

export class CheckoutService {
  constructor(
    private readonly repository: CheckoutRepository,
    private readonly merchants: MerchantService,
    private readonly customers: CustomerService,
    private readonly paymentMethods: PaymentMethodService,
    private readonly paymentIntents: PaymentIntentRepository,
    private readonly fraud: FraudService,
    private readonly webhooks: WebhookService,
    private readonly bus: MessageBus,
  ) {}

  async create(merchantId: string, input: CreateCheckoutSessionInput): Promise<CheckoutView> {
    const merchant = await this.merchants.requireActive(merchantId);
    const currency = normalizeCurrency(input.currency);

    const lines = input.lineItems.map((line) => ({
      name: line.name,
      description: line.description,
      unitAmount: line.unitAmount,
      quantity: line.quantity,
      currency,
    }));
    const amountTotal = lines.reduce(
      (sum, line) => sum + line.unitAmount * BigInt(line.quantity),
      0n,
    );
    assertChargeableAmount(amountTotal, currency);

    const customer = input.customerId
      ? await this.customers.require(input.customerId, merchantId)
      : null;

    const expiresInMinutes = Math.min(
      input.expiresInMinutes ?? DEFAULT_EXPIRY_MINUTES,
      MAX_EXPIRY_MINUTES,
    );

    const session = await this.repository.create({
      publicId: generateId(ID_PREFIX.checkoutSession),
      merchantId: merchant.id,
      customerId: customer?.id,
      currency,
      amountTotal,
      customerEmail: input.customerEmail ?? customer?.email,
      successUrl: input.successUrl,
      cancelUrl: input.cancelUrl,
      metadata: input.metadata as object | undefined,
      expiresAt: new Date(Date.now() + expiresInMinutes * 60 * 1000),
      lines,
    });
    return serializeCheckoutSession(session);
  }

  async getForMerchant(publicId: string, merchantId: string): Promise<CheckoutView> {
    const session = await this.repository.findByPublicId(publicId);
    if (!session || session.merchant.id !== merchantId) {
      throw new NotFoundError('checkout session', publicId);
    }
    return serializeCheckoutSession(session);
  }

  async list(
    merchantId: string,
    status: CheckoutSessionStatus | undefined,
    page: PageParams,
  ): Promise<Paginated<CheckoutView>> {
    const { rows, total } = await this.repository.list(merchantId, status, page);
    return paginated(rows.map(serializeCheckoutSession), total, page);
  }

  // Powers the hosted checkout page; exposes no merchant internals.
  async getPublic(publicId: string): Promise<PublicCheckoutView> {
    const session = await this.requireSession(publicId);
    if (session.status === 'OPEN' && session.expiresAt < new Date()) {
      const expired = await this.expireSession(session);
      return serializePublicCheckout(expired);
    }
    return serializePublicCheckout(session);
  }

  async complete(publicId: string, input: CompleteCheckoutInput): Promise<PublicCheckoutView> {
    const session = await this.requireSession(publicId);

    if (session.status === 'EXPIRED' || session.expiresAt < new Date()) {
      if (session.status === 'OPEN') {
        await this.expireSession(session);
      }
      throw new UnprocessableError('This checkout session has expired', 'session_expired');
    }
    if (session.status !== 'OPEN') {
      throw new UnprocessableError('This checkout session is already complete', 'session_complete');
    }
    if (session.paymentIntent?.status === 'PROCESSING') {
      throw new UnprocessableError(
        'A payment for this session is already being processed',
        'payment_in_progress',
      );
    }

    const email = session.customer?.email ?? input.email ?? session.customerEmail;
    if (!email) {
      throw new UnprocessableError('An email address is required to pay', 'email_required');
    }

    const customer = session.customer
      ? await prisma.customer.findUniqueOrThrow({ where: { id: session.customer.id } })
      : await this.customers.getOrCreateByEmail(session.merchant.id, email, input.name);

    const paymentMethod = await this.paymentMethods.tokenize(customer.id, {
      cardNumber: input.cardNumber,
      expMonth: input.expMonth,
      expYear: input.expYear,
      cvc: input.cvc,
    });

    const piPublicId = generateId(ID_PREFIX.paymentIntent);
    const intent = await this.paymentIntents.create({
      publicId: piPublicId,
      merchantId: session.merchant.id,
      customerId: customer.id,
      paymentMethodId: paymentMethod.id,
      amount: session.amountTotal,
      currency: session.currency,
      status: 'PROCESSING',
      clientSecret: generateClientSecret(piPublicId),
      description: `Checkout ${session.publicId}`,
    });

    const merchant = await this.merchants.requireActive(session.merchant.id);
    const fraudResult = await this.fraud.assess({
      merchant,
      paymentIntent: intent,
      paymentMethod,
      customer,
    });
    if (fraudResult.verdict === 'BLOCK') {
      await this.paymentIntents.update(intent.id, {
        status: 'FAILED',
        lastErrorCode: 'blocked_by_fraud',
        lastErrorMessage: 'This payment was blocked by fraud checks',
      });
      throw new UnprocessableError('Your payment could not be processed', 'payment_blocked');
    }

    const updated = await this.repository.update(session.id, {
      paymentIntentId: intent.id,
      customerId: customer.id,
      customerEmail: email,
    });
    await this.bus.publish(QUEUES.paymentProcessing, {
      kind: 'process_payment_intent',
      paymentIntentId: intent.id,
    });

    return serializePublicCheckout(updated);
  }

  async expireDue(limit = 100): Promise<number> {
    const sessions = await this.repository.findExpiredOpen(limit);
    for (const session of sessions) {
      await this.expireSession(session);
    }
    return sessions.length;
  }

  private async expireSession(session: CheckoutSessionWithRefs): Promise<CheckoutSessionWithRefs> {
    const expired = await this.repository.update(session.id, { status: 'EXPIRED' });
    await this.webhooks.emit(session.merchant.id, 'checkout.session.expired', {
      id: session.publicId,
      status: 'EXPIRED',
      amountTotal: Number(session.amountTotal),
      currency: session.currency,
    });
    return expired;
  }

  private async requireSession(publicId: string): Promise<CheckoutSessionWithRefs> {
    const session = await this.repository.findByPublicId(publicId);
    if (!session) {
      throw new NotFoundError('checkout session', publicId);
    }
    return session;
  }
}

interface LineItemView {
  name: string;
  description: string | null;
  unitAmount: number;
  quantity: number;
}

export interface CheckoutView {
  id: string;
  status: string;
  currency: string;
  amountTotal: number;
  customerId: string | null;
  customerEmail: string | null;
  paymentIntentId: string | null;
  successUrl: string;
  cancelUrl: string;
  lineItems: LineItemView[];
  metadata: unknown;
  expiresAt: string;
  completedAt: string | null;
  createdAt: string;
}

export interface PublicCheckoutView {
  id: string;
  status: string;
  merchantName: string;
  currency: string;
  amountTotal: number;
  lineItems: LineItemView[];
  successUrl: string;
  cancelUrl: string;
  expiresAt: string;
  payment: { status: string; errorCode: string | null; errorMessage: string | null } | null;
}

function lineItems(session: CheckoutSessionWithRefs): LineItemView[] {
  return session.lineItems.map((line) => ({
    name: line.name,
    description: line.description,
    unitAmount: Number(line.unitAmount),
    quantity: line.quantity,
  }));
}

export function serializeCheckoutSession(session: CheckoutSessionWithRefs): CheckoutView {
  return {
    id: session.publicId,
    status: session.status,
    currency: session.currency,
    amountTotal: Number(session.amountTotal),
    customerId: session.customer?.publicId ?? null,
    customerEmail: session.customerEmail,
    paymentIntentId: session.paymentIntent?.publicId ?? null,
    successUrl: session.successUrl,
    cancelUrl: session.cancelUrl,
    lineItems: lineItems(session),
    metadata: session.metadata,
    expiresAt: session.expiresAt.toISOString(),
    completedAt: session.completedAt?.toISOString() ?? null,
    createdAt: session.createdAt.toISOString(),
  };
}

export function serializePublicCheckout(session: CheckoutSessionWithRefs): PublicCheckoutView {
  return {
    id: session.publicId,
    status: session.status,
    merchantName: session.merchant.businessName,
    currency: session.currency,
    amountTotal: Number(session.amountTotal),
    lineItems: lineItems(session),
    successUrl: session.successUrl,
    cancelUrl: session.cancelUrl,
    expiresAt: session.expiresAt.toISOString(),
    payment: session.paymentIntent
      ? {
          status: session.paymentIntent.status,
          errorCode: session.paymentIntent.lastErrorCode,
          errorMessage: session.paymentIntent.lastErrorMessage,
        }
      : null,
  };
}
