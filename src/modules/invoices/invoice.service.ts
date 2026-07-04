import { Prisma } from '@prisma/client';

import { logger } from '@/config/logger';
import { env } from '@/config/env';
import { QUEUES, type MessageBus } from '@/queues/contracts';
import { NotFoundError, UnprocessableError } from '@/shared/errors';
import { generateClientSecret, generateId, ID_PREFIX } from '@/shared/ids';
import { formatAmount, normalizeCurrency } from '@/shared/money';
import { type Paginated, paginated, type PageParams } from '@/shared/pagination';

import { type CustomerService } from '../customers/customer.service';
import { type MerchantService } from '../merchants/merchant.service';
import { type PaymentMethodRepository } from '../payment-methods/payment-method.repository';
import { type PaymentIntentRepository } from '../payment-intents/payment-intent.repository';
import { type PaymentProcessor } from '../payment-intents/payment-processor';
import { type SubscriptionWithRefs } from '../subscriptions/subscription.repository';
import { type WebhookService } from '../webhooks/webhook.service';

import {
  type InvoiceFilters,
  type InvoiceRepository,
  type InvoiceWithRefs,
} from './invoice.repository';

export interface CreateInvoiceInput {
  customerId: string;
  currency: string;
  description?: string;
  dueDate?: Date;
  finalize?: boolean;
  lineItems: { description: string; quantity: number; unitAmount: bigint }[];
}

export class InvoiceService {
  constructor(
    private readonly repository: InvoiceRepository,
    private readonly merchants: MerchantService,
    private readonly customers: CustomerService,
    private readonly paymentMethods: PaymentMethodRepository,
    private readonly paymentIntents: PaymentIntentRepository,
    private readonly processor: PaymentProcessor,
    private readonly webhooks: WebhookService,
    private readonly bus: MessageBus,
  ) {}

  async create(merchantId: string, input: CreateInvoiceInput): Promise<InvoiceView> {
    const merchant = await this.merchants.requireActive(merchantId);
    const customer = await this.customers.require(input.customerId, merchantId);
    const currency = normalizeCurrency(input.currency);

    const lines = input.lineItems.map((line) => ({
      description: line.description,
      quantity: line.quantity,
      unitAmount: line.unitAmount,
      amount: line.unitAmount * BigInt(line.quantity),
    }));
    const amountDue = lines.reduce((sum, line) => sum + line.amount, 0n);
    if (amountDue <= 0n) {
      throw new UnprocessableError('Invoice total must be positive', 'invalid_amount');
    }

    const finalize = input.finalize ?? false;
    const invoice = await this.createWithNumber({
      publicId: generateId(ID_PREFIX.invoice),
      merchantId: merchant.id,
      customerId: customer.id,
      status: finalize ? 'OPEN' : 'DRAFT',
      currency,
      amountDue,
      description: input.description,
      dueDate: input.dueDate,
      finalizedAt: finalize ? new Date() : null,
      lines,
    });

    if (finalize) {
      await this.announceFinalized(invoice);
    }
    return serializeInvoice(invoice);
  }

  async finalize(publicId: string, merchantId: string): Promise<InvoiceView> {
    const invoice = await this.require(publicId, merchantId);
    if (invoice.status !== 'DRAFT') {
      throw new UnprocessableError(
        `Only draft invoices can be finalized (current status: ${invoice.status})`,
        'invalid_invoice_status',
      );
    }
    const updated = await this.repository.update(invoice.id, {
      status: 'OPEN',
      finalizedAt: new Date(),
    });
    await this.announceFinalized(updated);
    return serializeInvoice(updated);
  }

  async pay(publicId: string, merchantId: string): Promise<InvoiceView> {
    const invoice = await this.require(publicId, merchantId);
    if (invoice.status !== 'OPEN') {
      throw new UnprocessableError(
        `Only open invoices can be paid (current status: ${invoice.status})`,
        'invalid_invoice_status',
      );
    }
    await this.bus.publish(QUEUES.paymentProcessing, {
      kind: 'pay_invoice',
      invoiceId: invoice.id,
    });
    return serializeInvoice(invoice);
  }

  async void(publicId: string, merchantId: string): Promise<InvoiceView> {
    const invoice = await this.require(publicId, merchantId);
    if (invoice.status !== 'DRAFT' && invoice.status !== 'OPEN') {
      throw new UnprocessableError(
        `Only draft or open invoices can be voided (current status: ${invoice.status})`,
        'invalid_invoice_status',
      );
    }
    const updated = await this.repository.update(invoice.id, {
      status: 'VOID',
      voidedAt: new Date(),
      nextPaymentAttemptAt: null,
    });
    return serializeInvoice(updated);
  }

  async get(publicId: string, merchantId: string): Promise<InvoiceView> {
    return serializeInvoice(await this.require(publicId, merchantId));
  }

  async list(
    merchantId: string,
    filters: InvoiceFilters,
    page: PageParams,
  ): Promise<Paginated<InvoiceView>> {
    const { rows, total } = await this.repository.list(merchantId, filters, page);
    return paginated(rows.map(serializeInvoice), total, page);
  }

  async hasOpenInvoiceForSubscription(subscriptionId: string): Promise<boolean> {
    return this.repository.existsOpenForSubscription(subscriptionId);
  }

  async createRenewalInvoice(subscription: SubscriptionWithRefs): Promise<InvoiceWithRefs> {
    const period = `${subscription.currentPeriodStart.toISOString().slice(0, 10)} – ${subscription.currentPeriodEnd.toISOString().slice(0, 10)}`;
    const invoice = await this.createWithNumber({
      publicId: generateId(ID_PREFIX.invoice),
      merchantId: subscription.merchantId,
      customerId: subscription.customer.id,
      subscriptionId: subscription.id,
      status: 'OPEN',
      currency: subscription.plan.currency,
      amountDue: subscription.plan.amount,
      description: `Subscription to ${subscription.plan.name}`,
      dueDate: new Date(),
      finalizedAt: new Date(),
      lines: [
        {
          description: `${subscription.plan.name} (${period})`,
          quantity: 1,
          unitAmount: subscription.plan.amount,
          amount: subscription.plan.amount,
        },
      ],
    });
    await this.announceFinalized(invoice);
    return invoice;
  }

  // Worker entry point for the pay_invoice job.
  async chargeInvoice(invoiceId: string): Promise<void> {
    const invoice = await this.repository.findById(invoiceId);
    if (!invoice || invoice.status !== 'OPEN') {
      return;
    }
    if (invoice.paymentIntent && invoice.paymentIntent.status === 'PROCESSING') {
      return;
    }

    const paymentMethod = invoice.subscription?.defaultPaymentMethodId
      ? await this.paymentMethods.findById(invoice.subscription.defaultPaymentMethodId)
      : await this.paymentMethods.findDefaultForCustomer(invoice.customer.id);

    if (!paymentMethod || paymentMethod.detachedAt !== null) {
      logger.warn('invoice has no usable payment method', { invoiceId: invoice.publicId });
      await this.repository.update(invoice.id, {
        attemptCount: { increment: 1 },
        nextPaymentAttemptAt: null,
      });
      return;
    }

    const publicId = generateId(ID_PREFIX.paymentIntent);
    const intent = await this.paymentIntents.create({
      publicId,
      merchantId: invoice.merchantId,
      customerId: invoice.customer.id,
      paymentMethodId: paymentMethod.id,
      amount: invoice.amountDue - invoice.amountPaid,
      currency: invoice.currency,
      status: 'PROCESSING',
      clientSecret: generateClientSecret(publicId),
      description: `Invoice ${invoice.number}`,
    });
    await this.repository.update(invoice.id, { paymentIntentId: intent.id });
    await this.processor.processPaymentIntent(intent.id);
  }

  async runDunning(limit = 50): Promise<number> {
    const due = await this.repository.findDueForDunning(limit);
    for (const invoice of due) {
      await this.repository.update(invoice.id, { nextPaymentAttemptAt: null });
      await this.bus.publish(QUEUES.paymentProcessing, {
        kind: 'pay_invoice',
        invoiceId: invoice.id,
      });
    }
    return due.length;
  }

  private async createWithNumber(
    data: Omit<Parameters<InvoiceRepository['create']>[0], 'number'>,
  ): Promise<InvoiceWithRefs> {
    const year = new Date().getUTCFullYear();
    const prefix = `INV-${year}-`;
    // Sequence-per-merchant enforced by the (merchantId, number) unique
    // constraint; on a rare concurrent clash we recount and retry.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const next = (await this.repository.countWithNumberPrefix(data.merchantId, prefix)) + 1;
      try {
        return await this.repository.create({
          ...data,
          number: `${prefix}${String(next).padStart(4, '0')}`,
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          continue;
        }
        throw error;
      }
    }
    throw new UnprocessableError('Could not allocate an invoice number', 'invoice_number_conflict');
  }

  private async announceFinalized(invoice: InvoiceWithRefs): Promise<void> {
    await this.webhooks.emit(invoice.merchantId, 'invoice.finalized', {
      ...serializeInvoice(invoice),
    });
    await this.bus.publish(QUEUES.email, {
      to: invoice.customer.email,
      template: 'invoice-created',
      context: {
        number: invoice.number,
        amount: formatAmount(invoice.amountDue, invoice.currency),
        dashboardUrl: env.DASHBOARD_URL,
      },
    });
  }

  private async require(publicId: string, merchantId: string): Promise<InvoiceWithRefs> {
    const invoice = await this.repository.findByPublicId(publicId, merchantId);
    if (!invoice) {
      throw new NotFoundError('invoice', publicId);
    }
    return invoice;
  }
}

export interface InvoiceView {
  id: string;
  number: string;
  status: string;
  currency: string;
  amountDue: number;
  amountPaid: number;
  customerId: string;
  subscriptionId: string | null;
  paymentIntentId: string | null;
  description: string | null;
  dueDate: string | null;
  lineItems: { description: string; quantity: number; unitAmount: number; amount: number }[];
  attemptCount: number;
  nextPaymentAttemptAt: string | null;
  finalizedAt: string | null;
  paidAt: string | null;
  voidedAt: string | null;
  createdAt: string;
}

export function serializeInvoice(invoice: InvoiceWithRefs): InvoiceView {
  return {
    id: invoice.publicId,
    number: invoice.number,
    status: invoice.status,
    currency: invoice.currency,
    amountDue: Number(invoice.amountDue),
    amountPaid: Number(invoice.amountPaid),
    customerId: invoice.customer.publicId,
    subscriptionId: invoice.subscription?.publicId ?? null,
    paymentIntentId: invoice.paymentIntent?.publicId ?? null,
    description: invoice.description,
    dueDate: invoice.dueDate?.toISOString() ?? null,
    lineItems: invoice.lineItems.map((line) => ({
      description: line.description,
      quantity: line.quantity,
      unitAmount: Number(line.unitAmount),
      amount: Number(line.amount),
    })),
    attemptCount: invoice.attemptCount,
    nextPaymentAttemptAt: invoice.nextPaymentAttemptAt?.toISOString() ?? null,
    finalizedAt: invoice.finalizedAt?.toISOString() ?? null,
    paidAt: invoice.paidAt?.toISOString() ?? null,
    voidedAt: invoice.voidedAt?.toISOString() ?? null,
    createdAt: invoice.createdAt.toISOString(),
  };
}
