import { logger } from '@/config/logger';
import { QUEUES, type MessageBus } from '@/queues/contracts';
import { NotFoundError, UnprocessableError } from '@/shared/errors';
import { generateId, ID_PREFIX } from '@/shared/ids';
import { type Paginated, paginated, type PageParams } from '@/shared/pagination';

import { type AuditService } from '../audit/audit.service';
import { type CustomerService } from '../customers/customer.service';
import { type InvoiceService } from '../invoices/invoice.service';
import { type MerchantService } from '../merchants/merchant.service';
import { type PaymentMethodRepository } from '../payment-methods/payment-method.repository';
import { type PaymentMethodService } from '../payment-methods/payment-method.service';
import { type PlanService, serializePlan, type PlanView } from '../plans/plan.service';
import { type WebhookService } from '../webhooks/webhook.service';

import { advancePeriod } from './billing-period';
import {
  type SubscriptionFilters,
  type SubscriptionRepository,
  type SubscriptionWithRefs,
} from './subscription.repository';

export interface CreateSubscriptionInput {
  customerId: string;
  planId: string;
  paymentMethodId?: string;
}

export class SubscriptionService {
  constructor(
    private readonly repository: SubscriptionRepository,
    private readonly merchants: MerchantService,
    private readonly customers: CustomerService,
    private readonly plans: PlanService,
    private readonly paymentMethods: PaymentMethodService,
    private readonly paymentMethodRepository: PaymentMethodRepository,
    private readonly invoices: InvoiceService,
    private readonly webhooks: WebhookService,
    private readonly audit: AuditService,
    private readonly bus: MessageBus,
  ) {}

  async create(merchantId: string, input: CreateSubscriptionInput): Promise<SubscriptionView> {
    const merchant = await this.merchants.requireActive(merchantId);
    const customer = await this.customers.require(input.customerId, merchantId);
    const plan = await this.plans.require(input.planId, merchantId);
    if (!plan.active) {
      throw new UnprocessableError('This plan is no longer active', 'plan_inactive');
    }

    const paymentMethod = input.paymentMethodId
      ? await this.paymentMethods.requireUsable(input.paymentMethodId, merchantId)
      : await this.paymentMethodRepository.findDefaultForCustomer(customer.id);
    if (!paymentMethod) {
      throw new UnprocessableError(
        'The customer needs a payment method before subscribing',
        'payment_method_required',
      );
    }
    if (paymentMethod.customerId !== customer.id) {
      throw new UnprocessableError(
        'The payment method does not belong to this customer',
        'payment_method_mismatch',
      );
    }

    const now = new Date();
    const trialing = plan.trialPeriodDays > 0;
    const periodEnd = trialing
      ? new Date(now.getTime() + plan.trialPeriodDays * 24 * 60 * 60 * 1000)
      : advancePeriod(now, plan.interval, plan.intervalCount);

    const subscription = await this.repository.create({
      publicId: generateId(ID_PREFIX.subscription),
      merchantId: merchant.id,
      customerId: customer.id,
      planId: plan.id,
      defaultPaymentMethodId: paymentMethod.id,
      status: trialing ? 'TRIALING' : 'ACTIVE',
      currentPeriodStart: now,
      currentPeriodEnd: periodEnd,
      trialEnd: trialing ? periodEnd : null,
    });

    const view = serializeSubscription(subscription);
    await this.webhooks.emit(merchant.id, 'customer.subscription.created', { ...view });
    this.audit.record({
      actorType: 'API_KEY',
      merchantId: merchant.id,
      action: 'subscription.created',
      resourceType: 'subscription',
      resourceId: subscription.publicId,
      metadata: { plan: plan.publicId, trialing },
    });

    if (!trialing) {
      const invoice = await this.invoices.createRenewalInvoice(subscription);
      await this.bus.publish(QUEUES.paymentProcessing, {
        kind: 'pay_invoice',
        invoiceId: invoice.id,
      });
    }

    return view;
  }

  async get(publicId: string, merchantId: string): Promise<SubscriptionView> {
    return serializeSubscription(await this.require(publicId, merchantId));
  }

  async list(
    merchantId: string,
    filters: SubscriptionFilters,
    page: PageParams,
  ): Promise<Paginated<SubscriptionView>> {
    const { rows, total } = await this.repository.list(merchantId, filters, page);
    return paginated(rows.map(serializeSubscription), total, page);
  }

  async cancel(
    publicId: string,
    merchantId: string,
    atPeriodEnd: boolean,
  ): Promise<SubscriptionView> {
    const subscription = await this.require(publicId, merchantId);
    if (subscription.status === 'CANCELED') {
      throw new UnprocessableError('Subscription is already canceled', 'subscription_canceled');
    }

    if (atPeriodEnd) {
      const updated = await this.repository.update(subscription.id, { cancelAtPeriodEnd: true });
      const view = serializeSubscription(updated);
      await this.webhooks.emit(merchantId, 'customer.subscription.updated', { ...view });
      return view;
    }

    const updated = await this.repository.update(subscription.id, {
      status: 'CANCELED',
      canceledAt: new Date(),
      cancelAtPeriodEnd: false,
    });
    const view = serializeSubscription(updated);
    await this.webhooks.emit(merchantId, 'customer.subscription.deleted', { ...view });
    await this.bus.publish(QUEUES.email, {
      to: subscription.customer.email,
      template: 'subscription-canceled',
      context: { planName: subscription.plan.name },
    });
    return view;
  }

  async resume(publicId: string, merchantId: string): Promise<SubscriptionView> {
    const subscription = await this.require(publicId, merchantId);
    if (!subscription.cancelAtPeriodEnd || subscription.status === 'CANCELED') {
      throw new UnprocessableError(
        'Only subscriptions scheduled for cancellation can be resumed',
        'not_scheduled_for_cancellation',
      );
    }
    const updated = await this.repository.update(subscription.id, { cancelAtPeriodEnd: false });
    const view = serializeSubscription(updated);
    await this.webhooks.emit(merchantId, 'customer.subscription.updated', { ...view });
    return view;
  }

  // Scheduler entry point: rolls subscriptions whose period has ended.
  async renewDue(limit = 50): Promise<number> {
    const due = await this.repository.findDueForRenewal(limit);
    let processed = 0;

    for (const subscription of due) {
      try {
        if (subscription.cancelAtPeriodEnd) {
          const updated = await this.repository.update(subscription.id, {
            status: 'CANCELED',
            canceledAt: new Date(),
          });
          await this.webhooks.emit(subscription.merchantId, 'customer.subscription.deleted', {
            ...serializeSubscription(updated),
          });
          await this.bus.publish(QUEUES.email, {
            to: subscription.customer.email,
            template: 'subscription-canceled',
            context: { planName: subscription.plan.name },
          });
          processed += 1;
          continue;
        }

        const hasOpenInvoice = await this.invoices.hasOpenInvoiceForSubscription(subscription.id);
        if (hasOpenInvoice) {
          continue;
        }

        // Advance the billing period first (Stripe semantics): the renewal
        // invoice pays for the new period, and a failed charge leaves the
        // subscription PAST_DUE inside it rather than frozen in the old one.
        const advanced = await this.repository.update(subscription.id, {
          currentPeriodStart: subscription.currentPeriodEnd,
          currentPeriodEnd: advancePeriod(
            subscription.currentPeriodEnd,
            subscription.plan.interval,
            subscription.plan.intervalCount,
          ),
        });
        const invoice = await this.invoices.createRenewalInvoice(advanced);
        await this.bus.publish(QUEUES.paymentProcessing, {
          kind: 'pay_invoice',
          invoiceId: invoice.id,
        });
        processed += 1;
      } catch (error) {
        logger.error('subscription renewal failed', {
          subscriptionId: subscription.publicId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return processed;
  }

  private async require(publicId: string, merchantId: string): Promise<SubscriptionWithRefs> {
    const subscription = await this.repository.findByPublicId(publicId, merchantId);
    if (!subscription) {
      throw new NotFoundError('subscription', publicId);
    }
    return subscription;
  }
}

export interface SubscriptionView {
  id: string;
  status: string;
  customerId: string;
  plan: PlanView;
  defaultPaymentMethodId: string | null;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
  canceledAt: string | null;
  trialEnd: string | null;
  createdAt: string;
}

export function serializeSubscription(subscription: SubscriptionWithRefs): SubscriptionView {
  return {
    id: subscription.publicId,
    status: subscription.status,
    customerId: subscription.customer.publicId,
    plan: serializePlan(subscription.plan),
    defaultPaymentMethodId: subscription.defaultPaymentMethod?.publicId ?? null,
    currentPeriodStart: subscription.currentPeriodStart.toISOString(),
    currentPeriodEnd: subscription.currentPeriodEnd.toISOString(),
    cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
    canceledAt: subscription.canceledAt?.toISOString() ?? null,
    trialEnd: subscription.trialEnd?.toISOString() ?? null,
    createdAt: subscription.createdAt.toISOString(),
  };
}
