import { type RefundReason } from '@prisma/client';

import { logger } from '@/config/logger';
import { prisma } from '@/infra/prisma';
import { QUEUES, type MessageBus } from '@/queues/contracts';
import { isAppError, NotFoundError, UnprocessableError } from '@/shared/errors';
import { generateId, ID_PREFIX } from '@/shared/ids';
import { formatAmount } from '@/shared/money';
import { type Paginated, paginated, type PageParams } from '@/shared/pagination';

import { type AuditService } from '../audit/audit.service';
import { type NotificationService } from '../notifications/notification.service';
import { type PaymentIntentRepository } from '../payment-intents/payment-intent.repository';
import { type TransactionService } from '../transactions/transaction.service';
import { type WalletRepository } from '../wallets/wallet.repository';
import { type WalletService } from '../wallets/wallet.service';
import { type WebhookService } from '../webhooks/webhook.service';

import {
  type RefundFilters,
  type RefundRepository,
  type RefundWithRefs,
} from './refund.repository';

export interface CreateRefundInput {
  paymentIntentId: string;
  amount?: bigint;
  reason?: RefundReason;
}

export class RefundService {
  constructor(
    private readonly repository: RefundRepository,
    private readonly paymentIntents: PaymentIntentRepository,
    private readonly wallets: WalletService,
    private readonly walletRepository: WalletRepository,
    private readonly transactions: TransactionService,
    private readonly webhooks: WebhookService,
    private readonly notifications: NotificationService,
    private readonly audit: AuditService,
    private readonly bus: MessageBus,
  ) {}

  async create(merchantId: string, input: CreateRefundInput): Promise<RefundView> {
    const intent = await this.paymentIntents.findByPublicId(input.paymentIntentId, merchantId);
    if (!intent) {
      throw new NotFoundError('payment_intent', input.paymentIntentId);
    }
    if (intent.status !== 'SUCCEEDED') {
      throw new UnprocessableError(
        'Only succeeded payments can be refunded',
        'payment_not_refundable',
      );
    }

    const alreadyRefunded = await this.paymentIntents.sumRefunded(intent.id);
    const remaining = intent.amount - alreadyRefunded;
    const amount = input.amount ?? remaining;
    if (amount <= 0n || amount > remaining) {
      throw new UnprocessableError(
        `Refund amount must be between 1 and ${remaining} (already refunded: ${alreadyRefunded})`,
        'invalid_refund_amount',
      );
    }

    const refund = await this.repository.create({
      publicId: generateId(ID_PREFIX.refund),
      merchantId,
      paymentIntentId: intent.id,
      amount,
      currency: intent.currency,
      reason: input.reason ?? 'REQUESTED_BY_CUSTOMER',
    });

    await this.bus.publish(QUEUES.paymentProcessing, {
      kind: 'process_refund',
      refundId: refund.id,
    });
    this.audit.record({
      actorType: 'API_KEY',
      merchantId,
      action: 'refund.created',
      resourceType: 'refund',
      resourceId: refund.publicId,
      metadata: { paymentIntentId: intent.publicId, amount: Number(amount) },
    });

    return serializeRefund(refund);
  }

  // Worker entry point for the process_refund job.
  async processRefund(refundId: string): Promise<void> {
    const refund = await this.repository.findById(refundId);
    if (!refund || refund.status !== 'PENDING') {
      return;
    }

    const merchant = refund.paymentIntent.merchant;

    try {
      await prisma.$transaction(async (tx) => {
        const moved = await this.repository.transition(
          refund.id,
          'PENDING',
          { status: 'SUCCEEDED', processedAt: new Date() },
          tx,
        );
        if (!moved) {
          return;
        }

        const wallet = await this.walletRepository.getOrCreateMerchantWallet(
          tx,
          merchant.id,
          refund.currency,
        );
        await this.wallets.post(tx, wallet, {
          direction: 'DEBIT',
          type: 'REFUND',
          amount: refund.amount,
          entryKey: `re:${refund.id}:settlement`,
          sourceType: 'refund',
          sourceId: refund.publicId,
          description: `Refund for ${refund.paymentIntent.publicId}`,
        });

        await this.transactions.record(
          {
            merchantId: merchant.id,
            customerId: refund.paymentIntent.customerId,
            type: 'REFUND',
            status: 'SUCCEEDED',
            amount: refund.amount,
            currency: refund.currency,
            sourceType: 'refund',
            sourceId: refund.publicId,
            description: `Refund for ${refund.paymentIntent.publicId}`,
          },
          tx,
        );
      });
    } catch (error) {
      if (isAppError(error) && error.code === 'insufficient_funds') {
        await this.repository.update(refund.id, {
          status: 'FAILED',
          failureReason: 'insufficient_funds',
          processedAt: new Date(),
        });
        const failed = await this.repository.findById(refund.id);
        if (failed) {
          await this.webhooks.emit(merchant.id, 'refund.failed', { ...serializeRefund(failed) });
        }
        logger.warn('refund failed: insufficient merchant balance', {
          refundId: refund.publicId,
        });
        return;
      }
      throw error;
    }

    const settled = await this.repository.findById(refund.id);
    if (!settled || settled.status !== 'SUCCEEDED') {
      return;
    }

    await this.webhooks.emit(merchant.id, 'refund.succeeded', { ...serializeRefund(settled) });
    await this.notifications.dispatch({
      userId: merchant.owner.id,
      type: 'REFUND_PROCESSED',
      title: 'Refund processed',
      body: `${formatAmount(refund.amount, refund.currency)} refunded for ${refund.paymentIntent.publicId}`,
      data: { refundId: refund.publicId },
    });

    const customerEmail = refund.paymentIntent.customer?.email;
    if (customerEmail) {
      await this.bus.publish(QUEUES.email, {
        to: customerEmail,
        template: 'payment-receipt',
        context: {
          amount: `-${formatAmount(refund.amount, refund.currency)}`,
          merchantName: merchant.businessName,
          description: `Refund for payment ${refund.paymentIntent.publicId}`,
        },
      });
    }
  }

  async get(publicId: string, merchantId: string): Promise<RefundView> {
    const refund = await this.repository.findByPublicId(publicId, merchantId);
    if (!refund) {
      throw new NotFoundError('refund', publicId);
    }
    return serializeRefund(refund);
  }

  async list(
    merchantId: string,
    filters: RefundFilters,
    page: PageParams,
  ): Promise<Paginated<RefundView>> {
    const { rows, total } = await this.repository.list(merchantId, filters, page);
    return paginated(rows.map(serializeRefund), total, page);
  }
}

export interface RefundView {
  id: string;
  paymentIntentId: string;
  amount: number;
  currency: string;
  reason: string;
  status: string;
  failureReason: string | null;
  processedAt: string | null;
  createdAt: string;
}

export function serializeRefund(refund: RefundWithRefs): RefundView {
  return {
    id: refund.publicId,
    paymentIntentId: refund.paymentIntent.publicId,
    amount: Number(refund.amount),
    currency: refund.currency,
    reason: refund.reason,
    status: refund.status,
    failureReason: refund.failureReason,
    processedAt: refund.processedAt?.toISOString() ?? null,
    createdAt: refund.createdAt.toISOString(),
  };
}
