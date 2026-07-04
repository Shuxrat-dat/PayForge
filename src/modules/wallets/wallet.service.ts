import {
  type LedgerDirection,
  type LedgerEntry,
  type LedgerEntryType,
  type Prisma,
  type Wallet,
} from '@prisma/client';

import { prisma } from '@/infra/prisma';
import { NotFoundError, UnprocessableError } from '@/shared/errors';
import { assertChargeableAmount, normalizeCurrency } from '@/shared/money';
import { type Paginated, paginated, type PageParams } from '@/shared/pagination';

import { type TransactionService } from '../transactions/transaction.service';

import { type WalletRepository } from './wallet.repository';

export interface PostEntryInput {
  direction: LedgerDirection;
  type: LedgerEntryType;
  amount: bigint;
  entryKey?: string;
  sourceType?: string;
  sourceId?: string;
  description?: string;
  // Dispute holds may push a balance below zero, exactly like a real
  // acquirer clawing back contested funds.
  allowNegative?: boolean;
}

export class WalletService {
  constructor(
    private readonly repository: WalletRepository,
    private readonly transactions: TransactionService,
  ) {}

  // Posts a ledger entry against a locked wallet row. Callers own the
  // surrounding transaction so a payment, its fee and the ledger movement
  // commit or roll back together. An entryKey makes the posting idempotent
  // across worker retries.
  async post(tx: Prisma.TransactionClient, wallet: Wallet, input: PostEntryInput): Promise<void> {
    if (input.amount <= 0n) {
      throw new UnprocessableError('Ledger amounts must be positive', 'invalid_amount');
    }

    const balances = await this.repository.lockWallet(tx, wallet.id);

    if (input.entryKey) {
      const existing = await this.repository.findEntryByKey(tx, wallet.id, input.entryKey);
      if (existing) {
        return;
      }
    }

    const delta = input.direction === 'CREDIT' ? input.amount : -input.amount;
    const newAvailable = balances.availableAmount + delta;
    if (newAvailable < 0n && !input.allowNegative) {
      throw new UnprocessableError(
        'Wallet has insufficient funds for this operation',
        'insufficient_funds',
      );
    }

    await this.repository.createEntry(tx, {
      walletId: wallet.id,
      direction: input.direction,
      type: input.type,
      amount: input.amount,
      currency: wallet.currency,
      balanceAfter: newAvailable,
      entryKey: input.entryKey,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      description: input.description,
    });
    await this.repository.updateBalances(tx, wallet.id, newAvailable, balances.pendingAmount);
  }

  async creditMerchant(
    tx: Prisma.TransactionClient,
    merchantId: string,
    currency: string,
    input: PostEntryInput,
  ): Promise<void> {
    const wallet = await this.repository.getOrCreateMerchantWallet(tx, merchantId, currency);
    await this.post(tx, wallet, input);
  }

  async getBalances(merchantId: string): Promise<WalletView[]> {
    const wallets = await this.repository.listForMerchant(merchantId);
    return wallets.map(serializeWallet);
  }

  async listEntries(
    merchantId: string,
    currency: string,
    page: PageParams,
  ): Promise<Paginated<LedgerEntryView>> {
    const wallet = await this.repository.findMerchantWallet(
      merchantId,
      normalizeCurrency(currency),
    );
    if (!wallet) {
      throw new NotFoundError('wallet', currency.toUpperCase());
    }
    const { rows, total } = await this.repository.listEntries(wallet.id, page);
    return paginated(rows.map(serializeEntry), total, page);
  }

  async topUp(merchantId: string, currency: string, amount: bigint): Promise<WalletView> {
    const normalized = normalizeCurrency(currency);
    assertChargeableAmount(amount, normalized);

    const wallet = await prisma.$transaction(async (tx) => {
      const target = await this.repository.getOrCreateMerchantWallet(tx, merchantId, normalized);
      await this.post(tx, target, {
        direction: 'CREDIT',
        type: 'TOP_UP',
        amount,
        description: 'Test balance top-up',
      });
      await this.transactions.record(
        {
          merchantId,
          type: 'TOP_UP',
          status: 'SUCCEEDED',
          amount,
          currency: normalized,
          sourceType: 'wallet',
          sourceId: target.publicId,
          description: 'Test balance top-up',
        },
        tx,
      );
      return tx.wallet.findUniqueOrThrow({ where: { id: target.id } });
    });

    return serializeWallet(wallet);
  }
}

export interface WalletView {
  id: string;
  ownerType: string;
  currency: string;
  available: number;
  pending: number;
  updatedAt: string;
}

export interface LedgerEntryView {
  id: string;
  direction: string;
  type: string;
  amount: number;
  currency: string;
  balanceAfter: number;
  sourceType: string | null;
  sourceId: string | null;
  description: string | null;
  createdAt: string;
}

function serializeWallet(wallet: Wallet): WalletView {
  return {
    id: wallet.publicId,
    ownerType: wallet.ownerType,
    currency: wallet.currency,
    available: Number(wallet.availableAmount),
    pending: Number(wallet.pendingAmount),
    updatedAt: wallet.updatedAt.toISOString(),
  };
}

function serializeEntry(entry: LedgerEntry): LedgerEntryView {
  return {
    id: entry.id,
    direction: entry.direction,
    type: entry.type,
    amount: Number(entry.amount),
    currency: entry.currency,
    balanceAfter: Number(entry.balanceAfter),
    sourceType: entry.sourceType,
    sourceId: entry.sourceId,
    description: entry.description,
    createdAt: entry.createdAt.toISOString(),
  };
}
