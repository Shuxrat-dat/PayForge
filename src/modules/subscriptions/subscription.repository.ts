import { Prisma, type PrismaClient, type SubscriptionStatus } from '@prisma/client';

import { type PageParams, toSkipTake } from '@/shared/pagination';

const withRefs = Prisma.validator<Prisma.SubscriptionDefaultArgs>()({
  include: {
    plan: true,
    customer: { select: { id: true, publicId: true, email: true } },
    defaultPaymentMethod: { select: { publicId: true } },
  },
});

export type SubscriptionWithRefs = Prisma.SubscriptionGetPayload<typeof withRefs>;

export interface SubscriptionFilters {
  status?: SubscriptionStatus;
  customerId?: string;
  planId?: string;
}

export class SubscriptionRepository {
  constructor(private readonly db: PrismaClient) {}

  async create(data: Prisma.SubscriptionUncheckedCreateInput): Promise<SubscriptionWithRefs> {
    return this.db.subscription.create({ data, ...withRefs });
  }

  async findByPublicId(publicId: string, merchantId: string): Promise<SubscriptionWithRefs | null> {
    return this.db.subscription.findFirst({ where: { publicId, merchantId }, ...withRefs });
  }

  async findById(id: string): Promise<SubscriptionWithRefs | null> {
    return this.db.subscription.findUnique({ where: { id }, ...withRefs });
  }

  async list(
    merchantId: string,
    filters: SubscriptionFilters,
    page: PageParams,
  ): Promise<{ rows: SubscriptionWithRefs[]; total: number }> {
    const where: Prisma.SubscriptionWhereInput = {
      merchantId,
      status: filters.status,
      customer: filters.customerId ? { publicId: filters.customerId } : undefined,
      plan: filters.planId ? { publicId: filters.planId } : undefined,
    };
    const [rows, total] = await this.db.$transaction([
      this.db.subscription.findMany({
        where,
        ...withRefs,
        orderBy: { createdAt: 'desc' },
        ...toSkipTake(page),
      }),
      this.db.subscription.count({ where }),
    ]);
    return { rows, total };
  }

  async update(
    id: string,
    data: Prisma.SubscriptionUncheckedUpdateInput,
    tx?: Prisma.TransactionClient,
  ): Promise<SubscriptionWithRefs> {
    return (tx ?? this.db).subscription.update({ where: { id }, data, ...withRefs });
  }

  async findDueForRenewal(limit: number): Promise<SubscriptionWithRefs[]> {
    return this.db.subscription.findMany({
      where: {
        status: { in: ['ACTIVE', 'TRIALING'] },
        currentPeriodEnd: { lte: new Date() },
      },
      ...withRefs,
      orderBy: { currentPeriodEnd: 'asc' },
      take: limit,
    });
  }
}
