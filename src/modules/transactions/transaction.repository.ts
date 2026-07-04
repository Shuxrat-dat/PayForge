import {
  type Prisma,
  type PrismaClient,
  type Transaction,
  type TransactionStatus,
  type TransactionType,
} from '@prisma/client';

import { type PageParams, toSkipTake } from '@/shared/pagination';

export interface TransactionFilters {
  type?: TransactionType;
  status?: TransactionStatus;
  currency?: string;
  from?: Date;
  to?: Date;
  search?: string;
}

export class TransactionRepository {
  constructor(private readonly db: PrismaClient) {}

  async create(
    data: Prisma.TransactionUncheckedCreateInput,
    tx?: Prisma.TransactionClient,
  ): Promise<Transaction> {
    return (tx ?? this.db).transaction.create({ data });
  }

  async list(
    merchantId: string,
    filters: TransactionFilters,
    page: PageParams,
  ): Promise<{ rows: Transaction[]; total: number }> {
    const where: Prisma.TransactionWhereInput = {
      merchantId,
      type: filters.type,
      status: filters.status,
      currency: filters.currency,
      createdAt: { gte: filters.from, lte: filters.to },
      ...(filters.search
        ? {
            OR: [
              { publicId: filters.search },
              { description: { contains: filters.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [rows, total] = await this.db.$transaction([
      this.db.transaction.findMany({ where, orderBy: { createdAt: 'desc' }, ...toSkipTake(page) }),
      this.db.transaction.count({ where }),
    ]);
    return { rows, total };
  }
}
