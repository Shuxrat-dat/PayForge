import { setTimeout as sleep } from 'node:timers/promises';

import { env } from '@/config/env';
import { logger } from '@/config/logger';
import { prisma } from '@/infra/prisma';
import { QUEUES, type MessageBus } from '@/queues/contracts';
import { simulateCardOutcome, type CardOutcome } from '@/shared/cards';
import { generateId, ID_PREFIX } from '@/shared/ids';
import { calculateFee, formatAmount } from '@/shared/money';

import { serializeInvoice } from '../invoices/invoice.service';
import { type InvoiceRepository } from '../invoices/invoice.repository';
import { type NotificationService } from '../notifications/notification.service';
import { serializeSubscription } from '../subscriptions/subscription.service';
import { type SubscriptionRepository } from '../subscriptions/subscription.repository';
import { type TransactionService } from '../transactions/transaction.service';
import { type WalletService } from '../wallets/wallet.service';
import { type WebhookService } from '../webhooks/webhook.service';

import {
  type PaymentIntentForProcessing,
  type PaymentIntentRepository,
} from './payment-intent.repository';
import { serializePaymentIntent } from './payment-intent.service';

const MAX_INVOICE_ATTEMPTS = 3;
const DUNNING_RETRY_DELAY_MS = 24 * 60 * 60 * 1000;

// Simulates the card network round-trip and settles the outcome: money
// movement, fee collection, linked checkout/invoice state, webhooks and
// notifications. This is the only place a payment becomes real.
export class PaymentProcessor {
  constructor(
    private readonly intents: PaymentIntentRepository,
    private readonly invoices: InvoiceRepository,
    private readonly subscriptions: SubscriptionRepository,
    private readonly wallets: WalletService,
    private readonly transactions: TransactionService,
    private readonly webhooks: WebhookService,
    private readonly notifications: NotificationService,
    private readonly bus: MessageBus,
  ) {}

  async processPaymentIntent(paymentIntentId: string): Promise<void> {
    const intent = await this.intents.findForProcessing(paymentIntentId);
    if (!intent || intent.status !== 'PROCESSING') {
      return;
    }
    if (!intent.paymentMethod) {
      await this.settleDecline(intent, {
        outcome: 'decline',
        code: 'payment_method_missing',
        message: 'No payment method attached at processing time',
      });
      return;
    }

    if (!env.isTest) {
      // Card networks are not instant; make the async flow observable.
      await sleep(300 + Math.floor(Math.random() * 700));
    }

    const outcome = simulateCardOutcome(intent.paymentMethod.last4);
    if (outcome.outcome === 'success') {
      await this.settleSuccess(intent);
    } else {
      await this.settleDecline(intent, outcome);
    }
  }

  private async settleSuccess(intent: PaymentIntentForProcessing): Promise<void> {
    const fee = calculateFee(intent.amount, intent.merchant.feeBps);
    const settledAt = new Date();

    const settled = await prisma.$transaction(async (tx) => {
      const moved = await this.intents.transition(
        intent.id,
        ['PROCESSING'],
        { status: 'SUCCEEDED', succeededAt: settledAt },
        tx,
      );
      if (!moved) {
        return false;
      }

      await tx.payment.create({
        data: {
          publicId: generateId(ID_PREFIX.payment),
          paymentIntentId: intent.id,
          merchantId: intent.merchantId,
          paymentMethodId: intent.paymentMethodId,
          amount: intent.amount,
          feeAmount: fee,
          currency: intent.currency,
          status: 'SUCCEEDED',
          processedAt: settledAt,
        },
      });

      await this.wallets.creditMerchant(tx, intent.merchantId, intent.currency, {
        direction: 'CREDIT',
        type: 'PAYMENT',
        amount: intent.amount - fee,
        entryKey: `pi:${intent.id}:settlement`,
        sourceType: 'payment_intent',
        sourceId: intent.publicId,
        description: intent.description ?? 'Card payment',
      });

      await this.transactions.record(
        {
          merchantId: intent.merchantId,
          customerId: intent.customerId,
          type: 'CHARGE',
          status: 'SUCCEEDED',
          amount: intent.amount,
          feeAmount: fee,
          currency: intent.currency,
          sourceType: 'payment_intent',
          sourceId: intent.publicId,
          description: intent.description,
        },
        tx,
      );

      if (intent.checkoutSession && intent.checkoutSession.status === 'OPEN') {
        await tx.checkoutSession.update({
          where: { id: intent.checkoutSession.id },
          data: { status: 'COMPLETE', completedAt: settledAt },
        });
      }

      if (intent.invoice) {
        await tx.invoice.update({
          where: { id: intent.invoice.id },
          data: {
            status: 'PAID',
            amountPaid: intent.invoice.amountDue,
            paidAt: settledAt,
            nextPaymentAttemptAt: null,
            attemptCount: { increment: 1 },
          },
        });
        if (intent.invoice.subscription) {
          await tx.subscription.update({
            where: { id: intent.invoice.subscription.id },
            data: { status: 'ACTIVE' },
          });
        }
      }

      return true;
    });

    if (!settled) {
      return;
    }
    await this.announceSuccess(intent, fee);
  }

  private async announceSuccess(intent: PaymentIntentForProcessing, fee: bigint): Promise<void> {
    const merchantId = intent.merchantId;

    const fresh = await this.intents.findByPublicId(intent.publicId, merchantId);
    if (fresh) {
      await this.webhooks.emit(merchantId, 'payment_intent.succeeded', {
        ...serializePaymentIntent(fresh),
      });
    }

    if (intent.checkoutSession) {
      await this.webhooks.emit(merchantId, 'checkout.session.completed', {
        id: intent.checkoutSession.publicId,
        status: 'COMPLETE',
        amountTotal: Number(intent.checkoutSession.amountTotal),
        currency: intent.checkoutSession.currency,
        paymentIntentId: intent.publicId,
        customerEmail: intent.checkoutSession.customerEmail,
      });
    }

    if (intent.invoice) {
      const invoice = await this.invoices.findById(intent.invoice.id);
      if (invoice) {
        await this.webhooks.emit(merchantId, 'invoice.paid', { ...serializeInvoice(invoice) });
      }
      if (intent.invoice.subscription) {
        const subscription = await this.subscriptions.findById(intent.invoice.subscription.id);
        if (subscription) {
          await this.webhooks.emit(merchantId, 'customer.subscription.updated', {
            ...serializeSubscription(subscription),
          });
          await this.notifications.dispatch({
            userId: intent.merchant.owner.id,
            type: 'SUBSCRIPTION_RENEWED',
            title: 'Subscription payment collected',
            body: `${formatAmount(intent.amount, intent.currency)} collected for ${subscription.plan.name}`,
            data: { subscriptionId: subscription.publicId },
          });
        }
      }
    }

    await this.notifications.dispatch({
      userId: intent.merchant.owner.id,
      type: 'PAYMENT_SUCCEEDED',
      title: 'Payment received',
      body: `${formatAmount(intent.amount, intent.currency)} (fee ${formatAmount(fee, intent.currency)})`,
      data: { paymentIntentId: intent.publicId },
    });

    const receiptEmail = intent.customer?.email ?? intent.checkoutSession?.customerEmail;
    if (receiptEmail) {
      await this.bus.publish(QUEUES.email, {
        to: receiptEmail,
        template: 'payment-receipt',
        context: {
          amount: formatAmount(intent.amount, intent.currency),
          merchantName: intent.merchant.businessName,
          description: intent.description ?? 'Payment',
        },
      });
    }
  }

  private async settleDecline(
    intent: PaymentIntentForProcessing,
    outcome: Extract<CardOutcome, { outcome: 'decline' }>,
  ): Promise<void> {
    const settled = await prisma.$transaction(async (tx) => {
      const moved = await this.intents.transition(
        intent.id,
        ['PROCESSING'],
        {
          status: 'FAILED',
          lastErrorCode: outcome.code,
          lastErrorMessage: outcome.message,
        },
        tx,
      );
      if (!moved) {
        return false;
      }

      await tx.payment.create({
        data: {
          publicId: generateId(ID_PREFIX.payment),
          paymentIntentId: intent.id,
          merchantId: intent.merchantId,
          paymentMethodId: intent.paymentMethodId,
          amount: intent.amount,
          currency: intent.currency,
          status: 'FAILED',
          failureCode: outcome.code,
          failureMessage: outcome.message,
          processedAt: new Date(),
        },
      });

      if (intent.invoice) {
        const attempts = intent.invoice.attemptCount + 1;
        const exhausted = attempts >= MAX_INVOICE_ATTEMPTS;
        await tx.invoice.update({
          where: { id: intent.invoice.id },
          data: {
            attemptCount: attempts,
            status: exhausted ? 'UNCOLLECTIBLE' : 'OPEN',
            paymentIntentId: null,
            nextPaymentAttemptAt: exhausted ? null : new Date(Date.now() + DUNNING_RETRY_DELAY_MS),
          },
        });
        if (intent.invoice.subscription) {
          await tx.subscription.update({
            where: { id: intent.invoice.subscription.id },
            data: { status: exhausted ? 'UNPAID' : 'PAST_DUE' },
          });
        }
      }

      return true;
    });

    if (!settled) {
      return;
    }

    logger.info('payment declined', {
      paymentIntentId: intent.publicId,
      code: outcome.code,
    });

    const merchantId = intent.merchantId;
    const fresh = await this.intents.findByPublicId(intent.publicId, merchantId);
    if (fresh) {
      await this.webhooks.emit(merchantId, 'payment_intent.payment_failed', {
        ...serializePaymentIntent(fresh),
      });
    }

    if (intent.invoice) {
      const invoice = await this.invoices.findById(intent.invoice.id);
      if (invoice) {
        await this.webhooks.emit(merchantId, 'invoice.payment_failed', {
          ...serializeInvoice(invoice),
        });
      }
      if (intent.invoice.subscription) {
        const subscription = await this.subscriptions.findById(intent.invoice.subscription.id);
        if (subscription) {
          await this.webhooks.emit(merchantId, 'customer.subscription.updated', {
            ...serializeSubscription(subscription),
          });
        }
      }
    }

    await this.notifications.dispatch({
      userId: intent.merchant.owner.id,
      type: 'PAYMENT_FAILED',
      title: 'Payment failed',
      body: `${formatAmount(intent.amount, intent.currency)} — ${outcome.message}`,
      data: { paymentIntentId: intent.publicId, code: outcome.code },
    });
  }
}
