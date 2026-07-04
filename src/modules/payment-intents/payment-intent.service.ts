import { type Prisma } from '@prisma/client';

import { prisma } from '@/infra/prisma';
import { QUEUES, type MessageBus } from '@/queues/contracts';
import { NotFoundError, UnprocessableError } from '@/shared/errors';
import { generateClientSecret, generateId, ID_PREFIX } from '@/shared/ids';
import { assertChargeableAmount, normalizeCurrency } from '@/shared/money';
import { type Paginated, paginated, type PageParams } from '@/shared/pagination';

import { type AuditService } from '../audit/audit.service';
import { type CustomerService } from '../customers/customer.service';
import { type FraudService } from '../fraud/fraud.service';
import { type MerchantService } from '../merchants/merchant.service';
import { type PaymentMethodService } from '../payment-methods/payment-method.service';
import { type WebhookService } from '../webhooks/webhook.service';

import {
  type PaymentIntentFilters,
  type PaymentIntentRepository,
  type PaymentIntentWithRefs,
} from './payment-intent.repository';

export interface CreatePaymentIntentInput {
  amount: bigint;
  currency: string;
  customerId?: string;
  paymentMethodId?: string;
  description?: string;
  statementDescriptor?: string;
  metadata?: Record<string, unknown>;
}

export class PaymentIntentService {
  constructor(
    private readonly repository: PaymentIntentRepository,
    private readonly merchants: MerchantService,
    private readonly customers: CustomerService,
    private readonly paymentMethods: PaymentMethodService,
    private readonly fraud: FraudService,
    private readonly webhooks: WebhookService,
    private readonly audit: AuditService,
    private readonly bus: MessageBus,
  ) {}

  async create(merchantId: string, input: CreatePaymentIntentInput): Promise<PaymentIntentView> {
    const merchant = await this.merchants.requireActive(merchantId);
    const currency = normalizeCurrency(input.currency);
    assertChargeableAmount(input.amount, currency);

    const customer = input.customerId
      ? await this.customers.require(input.customerId, merchant.id)
      : null;
    const paymentMethod = input.paymentMethodId
      ? await this.paymentMethods.requireUsable(input.paymentMethodId, merchant.id)
      : null;
    if (paymentMethod && customer && paymentMethod.customerId !== customer.id) {
      throw new UnprocessableError(
        'The payment method does not belong to this customer',
        'payment_method_mismatch',
      );
    }

    const publicId = generateId(ID_PREFIX.paymentIntent);
    const intent = await this.repository.create({
      publicId,
      merchantId: merchant.id,
      customerId: customer?.id,
      paymentMethodId: paymentMethod?.id,
      amount: input.amount,
      currency,
      status: paymentMethod ? 'REQUIRES_CONFIRMATION' : 'REQUIRES_PAYMENT_METHOD',
      clientSecret: generateClientSecret(publicId),
      description: input.description,
      statementDescriptor: input.statementDescriptor ?? merchant.statementDescriptor,
      metadata: input.metadata as Prisma.InputJsonValue | undefined,
    });

    const view = serializePaymentIntent(intent);
    await this.webhooks.emit(merchant.id, 'payment_intent.created', { ...view });
    this.audit.record({
      actorType: 'API_KEY',
      merchantId: merchant.id,
      action: 'payment_intent.created',
      resourceType: 'payment_intent',
      resourceId: intent.publicId,
      metadata: { amount: Number(input.amount), currency },
    });
    return view;
  }

  async confirm(
    publicId: string,
    merchantId: string,
    paymentMethodId?: string,
  ): Promise<PaymentIntentView> {
    const merchant = await this.merchants.requireActive(merchantId);
    const intent = await this.requireIntent(publicId, merchantId);

    if (intent.status !== 'REQUIRES_PAYMENT_METHOD' && intent.status !== 'REQUIRES_CONFIRMATION') {
      throw new UnprocessableError(
        `Payment intent cannot be confirmed while in status ${intent.status}`,
        'invalid_intent_status',
      );
    }

    const methodPublicId = paymentMethodId ?? intent.paymentMethod?.publicId;
    if (!methodPublicId) {
      throw new UnprocessableError(
        'A payment method is required to confirm this payment intent',
        'payment_method_required',
      );
    }
    const paymentMethod = await this.paymentMethods.requireUsable(methodPublicId, merchantId);

    const customer = intent.customer
      ? await prisma.customer.findUnique({ where: { id: intent.customer.id } })
      : null;

    const fraudResult = await this.fraud.assess({
      merchant,
      paymentIntent: { ...intent, paymentMethodId: paymentMethod.id },
      paymentMethod,
      customer,
    });

    if (fraudResult.verdict === 'BLOCK') {
      const blocked = await this.repository.update(intent.id, {
        paymentMethodId: paymentMethod.id,
        status: 'FAILED',
        lastErrorCode: 'blocked_by_fraud',
        lastErrorMessage: 'This payment was blocked by fraud checks',
      });
      const view = serializePaymentIntent(blocked);
      await this.webhooks.emit(merchantId, 'payment_intent.payment_failed', { ...view });
      return view;
    }

    const moved = await this.repository.transition(
      intent.id,
      ['REQUIRES_PAYMENT_METHOD', 'REQUIRES_CONFIRMATION'],
      { paymentMethodId: paymentMethod.id, status: 'PROCESSING' },
    );
    if (!moved) {
      throw new UnprocessableError(
        'Payment intent was modified concurrently, refresh and try again',
        'invalid_intent_status',
      );
    }

    await this.bus.publish(QUEUES.paymentProcessing, {
      kind: 'process_payment_intent',
      paymentIntentId: intent.id,
    });

    const updated = await this.requireIntent(publicId, merchantId);
    return serializePaymentIntent(updated);
  }

  async cancel(publicId: string, merchantId: string): Promise<PaymentIntentView> {
    const intent = await this.requireIntent(publicId, merchantId);
    const moved = await this.repository.transition(
      intent.id,
      ['REQUIRES_PAYMENT_METHOD', 'REQUIRES_CONFIRMATION'],
      { status: 'CANCELED', canceledAt: new Date() },
    );
    if (!moved) {
      throw new UnprocessableError(
        `Payment intent cannot be canceled while in status ${intent.status}`,
        'invalid_intent_status',
      );
    }
    const updated = await this.requireIntent(publicId, merchantId);
    const view = serializePaymentIntent(updated);
    await this.webhooks.emit(merchantId, 'payment_intent.canceled', { ...view });
    return view;
  }

  async get(publicId: string, merchantId: string): Promise<PaymentIntentView> {
    return serializePaymentIntent(await this.requireIntent(publicId, merchantId));
  }

  async list(
    merchantId: string,
    filters: PaymentIntentFilters,
    page: PageParams,
  ): Promise<Paginated<PaymentIntentView>> {
    const { rows, total } = await this.repository.list(merchantId, filters, page);
    return paginated(rows.map(serializePaymentIntent), total, page);
  }

  private async requireIntent(
    publicId: string,
    merchantId: string,
  ): Promise<PaymentIntentWithRefs> {
    const intent = await this.repository.findByPublicId(publicId, merchantId);
    if (!intent) {
      throw new NotFoundError('payment_intent', publicId);
    }
    return intent;
  }
}

export interface PaymentIntentView {
  id: string;
  amount: number;
  currency: string;
  status: string;
  clientSecret: string;
  customerId: string | null;
  paymentMethodId: string | null;
  description: string | null;
  statementDescriptor: string | null;
  metadata: unknown;
  lastError: { code: string; message: string } | null;
  succeededAt: string | null;
  canceledAt: string | null;
  createdAt: string;
}

export function serializePaymentIntent(intent: PaymentIntentWithRefs): PaymentIntentView {
  return {
    id: intent.publicId,
    amount: Number(intent.amount),
    currency: intent.currency,
    status: intent.status,
    clientSecret: intent.clientSecret,
    customerId: intent.customer?.publicId ?? null,
    paymentMethodId: intent.paymentMethod?.publicId ?? null,
    description: intent.description,
    statementDescriptor: intent.statementDescriptor,
    metadata: intent.metadata,
    lastError: intent.lastErrorCode
      ? { code: intent.lastErrorCode, message: intent.lastErrorMessage ?? '' }
      : null,
    succeededAt: intent.succeededAt?.toISOString() ?? null,
    canceledAt: intent.canceledAt?.toISOString() ?? null,
    createdAt: intent.createdAt.toISOString(),
  };
}
