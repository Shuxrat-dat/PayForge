import {
  type Prisma,
  type Transaction,
  type TransactionStatus,
  type TransactionType,
} from '@prisma/client';

import { generateId, ID_PREFIX } from '@/shared/ids';
import { type Paginated, paginated, type PageParams } from '@/shared/pagination';

import { type TransactionFilters, type TransactionRepository } from './transaction.repository';

export interface RecordTransactionInput {
  merchantId: string;
  customerId?: string | null;
  type: TransactionType;
  status: TransactionStatus;
  amount: bigint;
  feeAmount?: bigint;
  currency: string;
  sourceType?: string;
  sourceId?: string;
  description?: string | null;
}

export class TransactionService {
  constructor(private readonly repository: TransactionRepository) {}

  async record(input: RecordTransactionInput, tx?: Prisma.TransactionClient): Promise<Transaction> {
    const feeAmount = input.feeAmount ?? 0n;
    return this.repository.create(
      {
        publicId: generateId(ID_PREFIX.transaction),
        merchantId: input.merchantId,
        customerId: input.customerId ?? null,
        type: input.type,
        status: input.status,
        amount: input.amount,
        feeAmount,
        netAmount: input.amount - feeAmount,
        currency: input.currency,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        description: input.description,
      },
      tx,
    );
  }

  async list(
    merchantId: string,
    filters: TransactionFilters,
    page: PageParams,
  ): Promise<Paginated<TransactionView>> {
    const { rows, total } = await this.repository.list(merchantId, filters, page);
    return paginated(rows.map(serializeTransaction), total, page);
  }
}

export interface TransactionView {
  id: string;
  type: string;
  status: string;
  amount: number;
  feeAmount: number;
  netAmount: number;
  currency: string;
  sourceType: string | null;
  sourceId: string | null;
  description: string | null;
  createdAt: string;
}

export function serializeTransaction(transaction: Transaction): TransactionView {
  return {
    id: transaction.publicId,
    type: transaction.type,
    status: transaction.status,
    amount: Number(transaction.amount),
    feeAmount: Number(transaction.feeAmount),
    netAmount: Number(transaction.netAmount),
    currency: transaction.currency,
    sourceType: transaction.sourceType,
    sourceId: transaction.sourceId,
    description: transaction.description,
    createdAt: transaction.createdAt.toISOString(),
  };
}
