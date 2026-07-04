import { type LedgerEntry, type Prisma, type PrismaClient, type Wallet } from '@prisma/client';

import { generateId, ID_PREFIX } from '@/shared/ids';
import { type PageParams, toSkipTake } from '@/shared/pagination';

interface LockedBalances {
  availableAmount: bigint;
  pendingAmount: bigint;
}

export class WalletRepository {
  constructor(private readonly db: PrismaClient) {}

  async listForMerchant(merchantId: string): Promise<Wallet[]> {
    return this.db.wallet.findMany({ where: { merchantId }, orderBy: { currency: 'asc' } });
  }

  async findMerchantWallet(merchantId: string, currency: string): Promise<Wallet | null> {
    return this.db.wallet.findUnique({
      where: { merchantId_currency: { merchantId, currency } },
    });
  }

  async getOrCreateMerchantWallet(
    tx: Prisma.TransactionClient,
    merchantId: string,
    currency: string,
  ): Promise<Wallet> {
    return tx.wallet.upsert({
      where: { merchantId_currency: { merchantId, currency } },
      update: {},
      create: {
        publicId: generateId(ID_PREFIX.wallet),
        ownerType: 'MERCHANT',
        merchantId,
        currency,
      },
    });
  }

  async getOrCreateCustomerWallet(
    tx: Prisma.TransactionClient,
    customerId: string,
    currency: string,
  ): Promise<Wallet> {
    return tx.wallet.upsert({
      where: { customerId_currency: { customerId, currency } },
      update: {},
      create: {
        publicId: generateId(ID_PREFIX.wallet),
        ownerType: 'CUSTOMER',
        customerId,
        currency,
      },
    });
  }

  // Serializes concurrent postings against the same wallet. Must be called
  // inside an interactive transaction; the lock is held until commit.
  async lockWallet(tx: Prisma.TransactionClient, walletId: string): Promise<LockedBalances> {
    const rows = await tx.$queryRaw<{ available_amount: bigint; pending_amount: bigint }[]>`
      SELECT available_amount, pending_amount FROM wallets WHERE id = ${walletId} FOR UPDATE
    `;
    const row = rows[0];
    if (!row) {
      throw new Error(`Wallet ${walletId} disappeared while locking`);
    }
    return { availableAmount: row.available_amount, pendingAmount: row.pending_amount };
  }

  async updateBalances(
    tx: Prisma.TransactionClient,
    walletId: string,
    availableAmount: bigint,
    pendingAmount: bigint,
  ): Promise<void> {
    await tx.wallet.update({
      where: { id: walletId },
      data: { availableAmount, pendingAmount },
    });
  }

  async findEntryByKey(
    tx: Prisma.TransactionClient,
    walletId: string,
    entryKey: string,
  ): Promise<LedgerEntry | null> {
    return tx.ledgerEntry.findUnique({
      where: { walletId_entryKey: { walletId, entryKey } },
    });
  }

  async createEntry(
    tx: Prisma.TransactionClient,
    data: Prisma.LedgerEntryUncheckedCreateInput,
  ): Promise<LedgerEntry> {
    return tx.ledgerEntry.create({ data });
  }

  async listEntries(
    walletId: string,
    page: PageParams,
  ): Promise<{ rows: LedgerEntry[]; total: number }> {
    const where = { walletId };
    const [rows, total] = await this.db.$transaction([
      this.db.ledgerEntry.findMany({ where, orderBy: { createdAt: 'desc' }, ...toSkipTake(page) }),
      this.db.ledgerEntry.count({ where }),
    ]);
    return { rows, total };
  }
}
