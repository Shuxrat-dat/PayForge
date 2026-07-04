import { type Merchant } from '@prisma/client';

import { ConflictError, ForbiddenError, NotFoundError } from '@/shared/errors';
import { generateId, ID_PREFIX } from '@/shared/ids';
import { normalizeCurrency } from '@/shared/money';

import { type AuditService } from '../audit/audit.service';
import { type WalletService, type WalletView } from '../wallets/wallet.service';

import { type MerchantRepository } from './merchant.repository';

export interface OnboardMerchantInput {
  businessName: string;
  country: string;
  defaultCurrency: string;
  statementDescriptor?: string;
  websiteUrl?: string;
}

export interface UpdateMerchantInput {
  businessName?: string;
  statementDescriptor?: string | null;
  websiteUrl?: string | null;
}

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export class MerchantService {
  constructor(
    private readonly repository: MerchantRepository,
    private readonly wallets: WalletService,
    private readonly audit: AuditService,
  ) {}

  async onboard(userId: string, input: OnboardMerchantInput): Promise<MerchantView> {
    const existing = await this.repository.findByOwnerId(userId);
    if (existing) {
      throw new ConflictError('This user already has a merchant account', 'merchant_exists');
    }
    const merchant = await this.repository.create({
      publicId: generateId(ID_PREFIX.merchant),
      ownerId: userId,
      businessName: input.businessName,
      country: input.country.toUpperCase(),
      defaultCurrency: normalizeCurrency(input.defaultCurrency),
      statementDescriptor: input.statementDescriptor,
      websiteUrl: input.websiteUrl,
    });
    this.audit.record({
      actorType: 'USER',
      actorId: userId,
      merchantId: merchant.id,
      action: 'merchant.created',
      resourceType: 'merchant',
      resourceId: merchant.publicId,
    });
    return serializeMerchant(merchant);
  }

  async getByOwner(userId: string): Promise<MerchantView> {
    const merchant = await this.requireByOwner(userId);
    return serializeMerchant(merchant);
  }

  async update(userId: string, input: UpdateMerchantInput): Promise<MerchantView> {
    const merchant = await this.requireByOwner(userId);
    const updated = await this.repository.update(merchant.id, input);
    this.audit.record({
      actorType: 'USER',
      actorId: userId,
      merchantId: merchant.id,
      action: 'merchant.updated',
      resourceType: 'merchant',
      resourceId: merchant.publicId,
      metadata: { fields: Object.keys(input) },
    });
    return serializeMerchant(updated);
  }

  async requireActive(merchantId: string): Promise<Merchant> {
    const merchant = await this.repository.findById(merchantId);
    if (!merchant) {
      throw new NotFoundError('merchant', merchantId);
    }
    if (merchant.status !== 'ACTIVE') {
      throw new ForbiddenError(
        'Merchant account must be active to perform this action',
        'merchant_inactive',
      );
    }
    return merchant;
  }

  async dashboard(merchantId: string): Promise<DashboardView> {
    const since = new Date(Date.now() - THIRTY_DAYS_MS);
    const [intentStats, activeSubscriptions, openDisputes, customers, balances] = await Promise.all(
      [
        this.repository.paymentIntentStats(merchantId, since),
        this.repository.activeSubscriptionCount(merchantId),
        this.repository.openDisputeCount(merchantId),
        this.repository.customerCount(merchantId),
        this.wallets.getBalances(merchantId),
      ],
    );

    const volume: DashboardView['last30Days']['volume'] = [];
    let succeeded = 0;
    let failed = 0;
    for (const row of intentStats) {
      if (row.status === 'SUCCEEDED') {
        succeeded += row._count._all;
        volume.push({ currency: row.currency, amount: Number(row._sum.amount ?? 0n) });
      }
      if (row.status === 'FAILED') {
        failed += row._count._all;
      }
    }

    return {
      balances,
      last30Days: { paymentsSucceeded: succeeded, paymentsFailed: failed, volume },
      activeSubscriptions,
      openDisputes,
      customers,
    };
  }

  private async requireByOwner(userId: string): Promise<Merchant> {
    const merchant = await this.repository.findByOwnerId(userId);
    if (!merchant) {
      throw new NotFoundError('merchant account');
    }
    return merchant;
  }
}

export interface MerchantView {
  id: string;
  businessName: string;
  country: string;
  defaultCurrency: string;
  status: string;
  statementDescriptor: string | null;
  websiteUrl: string | null;
  feeBps: number;
  createdAt: string;
}

export interface DashboardView {
  balances: WalletView[];
  last30Days: {
    paymentsSucceeded: number;
    paymentsFailed: number;
    volume: { currency: string; amount: number }[];
  };
  activeSubscriptions: number;
  openDisputes: number;
  customers: number;
}

export function serializeMerchant(merchant: Merchant): MerchantView {
  return {
    id: merchant.publicId,
    businessName: merchant.businessName,
    country: merchant.country,
    defaultCurrency: merchant.defaultCurrency,
    status: merchant.status,
    statementDescriptor: merchant.statementDescriptor,
    websiteUrl: merchant.websiteUrl,
    feeBps: merchant.feeBps,
    createdAt: merchant.createdAt.toISOString(),
  };
}
