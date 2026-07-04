import { Prisma, type DisputeStatus, type PrismaClient } from '@prisma/client';

import { type PageParams, toSkipTake } from '@/shared/pagination';

const withRefs = Prisma.validator<Prisma.DisputeDefaultArgs>()({
  include: {
    paymentIntent: { select: { publicId: true } },
    merchant: { include: { owner: { select: { id: true } } } },
  },
});

export type DisputeWithRefs = Prisma.DisputeGetPayload<typeof withRefs>;

export interface DisputeFilters {
  status?: DisputeStatus;
  merchantId?: string;
}

export class DisputeRepository {
  constructor(private readonly db: PrismaClient) {}

  async create(
    data: Prisma.DisputeUncheckedCreateInput,
    tx?: Prisma.TransactionClient,
  ): Promise<DisputeWithRefs> {
    return (tx ?? this.db).dispute.create({ data, ...withRefs });
  }

  async findByPublicId(publicId: string, merchantId?: string): Promise<DisputeWithRefs | null> {
    return this.db.dispute.findFirst({
      where: { publicId, ...(merchantId ? { merchantId } : {}) },
      ...withRefs,
    });
  }

  async list(
    filters: DisputeFilters,
    page: PageParams,
  ): Promise<{ rows: DisputeWithRefs[]; total: number }> {
    const where: Prisma.DisputeWhereInput = {
      merchantId: filters.merchantId,
      status: filters.status,
    };
    const [rows, total] = await this.db.$transaction([
      this.db.dispute.findMany({
        where,
        ...withRefs,
        orderBy: { createdAt: 'desc' },
        ...toSkipTake(page),
      }),
      this.db.dispute.count({ where }),
    ]);
    return { rows, total };
  }

  async update(
    id: string,
    data: Prisma.DisputeUncheckedUpdateInput,
    tx?: Prisma.TransactionClient,
  ): Promise<DisputeWithRefs> {
    return (tx ?? this.db).dispute.update({ where: { id }, data, ...withRefs });
  }

  async transition(
    id: string,
    from: DisputeStatus[],
    data: Prisma.DisputeUncheckedUpdateManyInput,
    tx?: Prisma.TransactionClient,
  ): Promise<boolean> {
    const result = await (tx ?? this.db).dispute.updateMany({
      where: { id, status: { in: from } },
      data,
    });
    return result.count === 1;
  }

  async findOverdue(limit: number): Promise<DisputeWithRefs[]> {
    return this.db.dispute.findMany({
      where: { status: 'NEEDS_RESPONSE', dueBy: { lt: new Date() } },
      ...withRefs,
      orderBy: { dueBy: 'asc' },
      take: limit,
    });
  }
}
