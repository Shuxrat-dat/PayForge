import { type DisputeReason } from '@prisma/client';

import { logger } from '@/config/logger';
import { prisma } from '@/infra/prisma';
import { NotFoundError, UnprocessableError } from '@/shared/errors';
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
  type DisputeFilters,
  type DisputeRepository,
  type DisputeWithRefs,
} from './dispute.repository';

const RESPONSE_WINDOW_DAYS = 7;

export class DisputeService {
  constructor(
    private readonly repository: DisputeRepository,
    private readonly paymentIntents: PaymentIntentRepository,
    private readonly wallets: WalletService,
    private readonly walletRepository: WalletRepository,
    private readonly transactions: TransactionService,
    private readonly webhooks: WebhookService,
    private readonly notifications: NotificationService,
    private readonly audit: AuditService,
  ) {}

  // Admin-only: simulates the card network reporting a chargeback. The
  // disputed amount is clawed back from the merchant balance immediately
  // and held until the dispute is resolved.
  async open(
    adminUserId: string,
    paymentIntentPublicId: string,
    reason: DisputeReason,
  ): Promise<DisputeView> {
    const intent = await prisma.paymentIntent.findUnique({
      where: { publicId: paymentIntentPublicId },
    });
    if (!intent) {
      throw new NotFoundError('payment_intent', paymentIntentPublicId);
    }
    if (intent.status !== 'SUCCEEDED') {
      throw new UnprocessableError(
        'Only succeeded payments can be disputed',
        'payment_not_disputable',
      );
    }
    const existing = await prisma.dispute.findFirst({
      where: { paymentIntentId: intent.id, status: { in: ['NEEDS_RESPONSE', 'UNDER_REVIEW'] } },
    });
    if (existing) {
      throw new UnprocessableError(
        'An open dispute already exists for this payment',
        'dispute_exists',
      );
    }

    const publicId = generateId(ID_PREFIX.dispute);
    const dispute = await prisma.$transaction(async (tx) => {
      const created = await this.repository.create(
        {
          publicId,
          merchantId: intent.merchantId,
          paymentIntentId: intent.id,
          amount: intent.amount,
          currency: intent.currency,
          reason,
          dueBy: new Date(Date.now() + RESPONSE_WINDOW_DAYS * 24 * 60 * 60 * 1000),
        },
        tx,
      );

      const wallet = await this.walletRepository.getOrCreateMerchantWallet(
        tx,
        intent.merchantId,
        intent.currency,
      );
      await this.wallets.post(tx, wallet, {
        direction: 'DEBIT',
        type: 'DISPUTE_HOLD',
        amount: intent.amount,
        entryKey: `dp:${created.id}:hold`,
        sourceType: 'dispute',
        sourceId: publicId,
        description: `Dispute hold for ${intent.publicId}`,
        allowNegative: true,
      });
      await this.transactions.record(
        {
          merchantId: intent.merchantId,
          customerId: intent.customerId,
          type: 'DISPUTE',
          status: 'SUCCEEDED',
          amount: intent.amount,
          currency: intent.currency,
          sourceType: 'dispute',
          sourceId: publicId,
          description: `Funds held for dispute on ${intent.publicId}`,
        },
        tx,
      );
      return created;
    });

    const view = serializeDispute(dispute);
    await this.webhooks.emit(intent.merchantId, 'dispute.created', { ...view });
    await this.notifications.dispatch({
      userId: dispute.merchant.owner.id,
      type: 'DISPUTE_OPENED',
      title: 'Payment disputed',
      body: `${formatAmount(dispute.amount, dispute.currency)} held for dispute on ${dispute.paymentIntent.publicId}. Respond by ${dispute.dueBy.toISOString().slice(0, 10)}.`,
      data: { disputeId: view.id },
    });
    this.audit.record({
      actorType: 'USER',
      actorId: adminUserId,
      merchantId: intent.merchantId,
      action: 'dispute.opened',
      resourceType: 'dispute',
      resourceId: publicId,
      metadata: { paymentIntentId: intent.publicId, reason },
    });
    return view;
  }

  async submitEvidence(
    publicId: string,
    merchantId: string,
    evidenceText: string,
  ): Promise<DisputeView> {
    const dispute = await this.requireForMerchant(publicId, merchantId);
    if (dispute.status !== 'NEEDS_RESPONSE') {
      throw new UnprocessableError(
        `Evidence can only be submitted while a dispute needs a response (current status: ${dispute.status})`,
        'invalid_dispute_status',
      );
    }
    const updated = await this.repository.update(dispute.id, {
      status: 'UNDER_REVIEW',
      evidenceText,
      evidenceSubmittedAt: new Date(),
    });
    const view = serializeDispute(updated);
    await this.webhooks.emit(merchantId, 'dispute.updated', { ...view });
    this.audit.record({
      actorType: 'USER',
      merchantId,
      action: 'dispute.evidence_submitted',
      resourceType: 'dispute',
      resourceId: publicId,
    });
    return view;
  }

  // Admin-only: closes the dispute. WON releases the hold back to the
  // merchant; LOST keeps the clawback in place.
  async resolve(
    adminUserId: string | null,
    publicId: string,
    outcome: 'WON' | 'LOST',
  ): Promise<DisputeView> {
    const dispute = await this.repository.findByPublicId(publicId);
    if (!dispute) {
      throw new NotFoundError('dispute', publicId);
    }

    const resolved = await prisma.$transaction(async (tx) => {
      const moved = await this.repository.transition(
        dispute.id,
        ['NEEDS_RESPONSE', 'UNDER_REVIEW'],
        { status: outcome, resolvedAt: new Date() },
        tx,
      );
      if (!moved) {
        throw new UnprocessableError('This dispute has already been resolved', 'dispute_resolved');
      }

      if (outcome === 'WON') {
        const wallet = await this.walletRepository.getOrCreateMerchantWallet(
          tx,
          dispute.merchantId,
          dispute.currency,
        );
        await this.wallets.post(tx, wallet, {
          direction: 'CREDIT',
          type: 'DISPUTE_RELEASE',
          amount: dispute.amount,
          entryKey: `dp:${dispute.id}:release`,
          sourceType: 'dispute',
          sourceId: dispute.publicId,
          description: `Dispute won, hold released for ${dispute.paymentIntent.publicId}`,
        });
        await this.transactions.record(
          {
            merchantId: dispute.merchantId,
            type: 'ADJUSTMENT',
            status: 'SUCCEEDED',
            amount: dispute.amount,
            currency: dispute.currency,
            sourceType: 'dispute',
            sourceId: dispute.publicId,
            description: `Dispute ${dispute.publicId} won, funds returned`,
          },
          tx,
        );
      }

      return this.repository.update(dispute.id, {}, tx);
    });

    const view = serializeDispute(resolved);
    await this.webhooks.emit(dispute.merchantId, 'dispute.closed', { ...view });
    await this.notifications.dispatch({
      userId: dispute.merchant.owner.id,
      type: 'DISPUTE_CLOSED',
      title: `Dispute ${outcome.toLowerCase()}`,
      body:
        outcome === 'WON'
          ? `You won the dispute on ${dispute.paymentIntent.publicId}; ${formatAmount(dispute.amount, dispute.currency)} was returned to your balance.`
          : `The dispute on ${dispute.paymentIntent.publicId} was lost; ${formatAmount(dispute.amount, dispute.currency)} remains withdrawn.`,
      data: { disputeId: view.id },
    });
    this.audit.record({
      actorType: adminUserId ? 'USER' : 'SYSTEM',
      actorId: adminUserId ?? undefined,
      merchantId: dispute.merchantId,
      action: 'dispute.resolved',
      resourceType: 'dispute',
      resourceId: publicId,
      metadata: { outcome },
    });
    return view;
  }

  async get(publicId: string, merchantId: string): Promise<DisputeView> {
    return serializeDispute(await this.requireForMerchant(publicId, merchantId));
  }

  async list(filters: DisputeFilters, page: PageParams): Promise<Paginated<DisputeView>> {
    const { rows, total } = await this.repository.list(filters, page);
    return paginated(rows.map(serializeDispute), total, page);
  }

  // Scheduler entry point: disputes nobody responded to are lost by default.
  async closeOverdue(limit = 50): Promise<number> {
    const overdue = await this.repository.findOverdue(limit);
    for (const dispute of overdue) {
      try {
        await this.resolve(null, dispute.publicId, 'LOST');
      } catch (error) {
        logger.error('failed to auto-close overdue dispute', {
          disputeId: dispute.publicId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return overdue.length;
  }

  private async requireForMerchant(publicId: string, merchantId: string): Promise<DisputeWithRefs> {
    const dispute = await this.repository.findByPublicId(publicId, merchantId);
    if (!dispute) {
      throw new NotFoundError('dispute', publicId);
    }
    return dispute;
  }
}

export interface DisputeView {
  id: string;
  paymentIntentId: string;
  amount: number;
  currency: string;
  reason: string;
  status: string;
  evidenceText: string | null;
  evidenceSubmittedAt: string | null;
  dueBy: string;
  resolvedAt: string | null;
  createdAt: string;
}

export function serializeDispute(dispute: DisputeWithRefs): DisputeView {
  return {
    id: dispute.publicId,
    paymentIntentId: dispute.paymentIntent.publicId,
    amount: Number(dispute.amount),
    currency: dispute.currency,
    reason: dispute.reason,
    status: dispute.status,
    evidenceText: dispute.evidenceText,
    evidenceSubmittedAt: dispute.evidenceSubmittedAt?.toISOString() ?? null,
    dueBy: dispute.dueBy.toISOString(),
    resolvedAt: dispute.resolvedAt?.toISOString() ?? null,
    createdAt: dispute.createdAt.toISOString(),
  };
}
