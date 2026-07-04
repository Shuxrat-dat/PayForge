import { Prisma, type PaymentIntentStatus, type PrismaClient } from '@prisma/client';

import { type PageParams, toSkipTake } from '@/shared/pagination';

const withRefs = Prisma.validator<Prisma.PaymentIntentDefaultArgs>()({
  include: {
    customer: { select: { id: true, publicId: true, email: true, createdAt: true } },
    paymentMethod: { select: { id: true, publicId: true, brand: true, last4: true } },
  },
});

const forProcessing = Prisma.validator<Prisma.PaymentIntentDefaultArgs>()({
  include: {
    merchant: { include: { owner: { select: { id: true, email: true } } } },
    customer: true,
    paymentMethod: true,
    checkoutSession: true,
    invoice: { include: { subscription: { include: { plan: true } } } },
  },
});

export type PaymentIntentWithRefs = Prisma.PaymentIntentGetPayload<typeof withRefs>;
export type PaymentIntentForProcessing = Prisma.PaymentIntentGetPayload<typeof forProcessing>;

export interface PaymentIntentFilters {
  status?: PaymentIntentStatus;
  customerId?: string;
  from?: Date;
  to?: Date;
  search?: string;
}

export class PaymentIntentRepository {
  constructor(private readonly db: PrismaClient) {}

  async create(data: Prisma.PaymentIntentUncheckedCreateInput): Promise<PaymentIntentWithRefs> {
    return this.db.paymentIntent.create({ data, ...withRefs });
  }

  async findByPublicId(
    publicId: string,
    merchantId: string,
  ): Promise<PaymentIntentWithRefs | null> {
    return this.db.paymentIntent.findFirst({ where: { publicId, merchantId }, ...withRefs });
  }

  async findForProcessing(id: string): Promise<PaymentIntentForProcessing | null> {
    return this.db.paymentIntent.findUnique({ where: { id }, ...forProcessing });
  }

  async list(
    merchantId: string,
    filters: PaymentIntentFilters,
    page: PageParams,
  ): Promise<{ rows: PaymentIntentWithRefs[]; total: number }> {
    const where: Prisma.PaymentIntentWhereInput = {
      merchantId,
      status: filters.status,
      customer: filters.customerId ? { publicId: filters.customerId } : undefined,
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
      this.db.paymentIntent.findMany({
        where,
        ...withRefs,
        orderBy: { createdAt: 'desc' },
        ...toSkipTake(page),
      }),
      this.db.paymentIntent.count({ where }),
    ]);
    return { rows, total };
  }

  async update(
    id: string,
    data: Prisma.PaymentIntentUncheckedUpdateInput,
    tx?: Prisma.TransactionClient,
  ): Promise<PaymentIntentWithRefs> {
    return (tx ?? this.db).paymentIntent.update({ where: { id }, data, ...withRefs });
  }

  // Guarded state transition: returns false when someone else already moved
  // the intent out of the expected status.
  async transition(
    id: string,
    from: PaymentIntentStatus[],
    data: Prisma.PaymentIntentUncheckedUpdateManyInput,
    tx?: Prisma.TransactionClient,
  ): Promise<boolean> {
    const result = await (tx ?? this.db).paymentIntent.updateMany({
      where: { id, status: { in: from } },
      data,
    });
    return result.count === 1;
  }

  async sumRefunded(paymentIntentId: string): Promise<bigint> {
    const result = await this.db.refund.aggregate({
      where: { paymentIntentId, status: { in: ['PENDING', 'SUCCEEDED'] } },
      _sum: { amount: true },
    });
    return result._sum.amount ?? 0n;
  }
}
