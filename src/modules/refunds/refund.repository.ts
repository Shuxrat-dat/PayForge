import { Prisma, type PrismaClient, type RefundStatus } from '@prisma/client';

import { type PageParams, toSkipTake } from '@/shared/pagination';

const withRefs = Prisma.validator<Prisma.RefundDefaultArgs>()({
  include: {
    paymentIntent: {
      include: {
        merchant: { include: { owner: { select: { id: true } } } },
        customer: { select: { publicId: true, email: true } },
      },
    },
  },
});

export type RefundWithRefs = Prisma.RefundGetPayload<typeof withRefs>;

export interface RefundFilters {
  status?: RefundStatus;
  paymentIntentId?: string;
}

export class RefundRepository {
  constructor(private readonly db: PrismaClient) {}

  async create(data: Prisma.RefundUncheckedCreateInput): Promise<RefundWithRefs> {
    return this.db.refund.create({ data, ...withRefs });
  }

  async findByPublicId(publicId: string, merchantId: string): Promise<RefundWithRefs | null> {
    return this.db.refund.findFirst({ where: { publicId, merchantId }, ...withRefs });
  }

  async findById(id: string): Promise<RefundWithRefs | null> {
    return this.db.refund.findUnique({ where: { id }, ...withRefs });
  }

  async list(
    merchantId: string,
    filters: RefundFilters,
    page: PageParams,
  ): Promise<{ rows: RefundWithRefs[]; total: number }> {
    const where: Prisma.RefundWhereInput = {
      merchantId,
      status: filters.status,
      paymentIntent: filters.paymentIntentId ? { publicId: filters.paymentIntentId } : undefined,
    };
    const [rows, total] = await this.db.$transaction([
      this.db.refund.findMany({
        where,
        ...withRefs,
        orderBy: { createdAt: 'desc' },
        ...toSkipTake(page),
      }),
      this.db.refund.count({ where }),
    ]);
    return { rows, total };
  }

  async update(
    id: string,
    data: Prisma.RefundUncheckedUpdateInput,
    tx?: Prisma.TransactionClient,
  ): Promise<RefundWithRefs> {
    return (tx ?? this.db).refund.update({ where: { id }, data, ...withRefs });
  }

  // Guarded transition so a redelivered queue message cannot settle twice.
  async transition(
    id: string,
    from: RefundStatus,
    data: Prisma.RefundUncheckedUpdateManyInput,
    tx?: Prisma.TransactionClient,
  ): Promise<boolean> {
    const result = await (tx ?? this.db).refund.updateMany({
      where: { id, status: from },
      data,
    });
    return result.count === 1;
  }
}
