import { Prisma, type CheckoutSessionStatus, type PrismaClient } from '@prisma/client';

import { type PageParams, toSkipTake } from '@/shared/pagination';

const withRefs = Prisma.validator<Prisma.CheckoutSessionDefaultArgs>()({
  include: {
    lineItems: true,
    merchant: { select: { id: true, publicId: true, businessName: true, status: true } },
    customer: { select: { id: true, publicId: true, email: true } },
    paymentIntent: {
      select: { publicId: true, status: true, lastErrorCode: true, lastErrorMessage: true },
    },
  },
});

export type CheckoutSessionWithRefs = Prisma.CheckoutSessionGetPayload<typeof withRefs>;

export class CheckoutRepository {
  constructor(private readonly db: PrismaClient) {}

  async create(
    data: Prisma.CheckoutSessionUncheckedCreateInput & {
      lines: {
        name: string;
        description?: string;
        unitAmount: bigint;
        quantity: number;
        currency: string;
      }[];
    },
  ): Promise<CheckoutSessionWithRefs> {
    const { lines, ...session } = data;
    return this.db.checkoutSession.create({
      data: { ...session, lineItems: { create: lines } },
      ...withRefs,
    });
  }

  async findByPublicId(publicId: string): Promise<CheckoutSessionWithRefs | null> {
    return this.db.checkoutSession.findUnique({ where: { publicId }, ...withRefs });
  }

  async list(
    merchantId: string,
    status: CheckoutSessionStatus | undefined,
    page: PageParams,
  ): Promise<{ rows: CheckoutSessionWithRefs[]; total: number }> {
    const where: Prisma.CheckoutSessionWhereInput = { merchantId, status };
    const [rows, total] = await this.db.$transaction([
      this.db.checkoutSession.findMany({
        where,
        ...withRefs,
        orderBy: { createdAt: 'desc' },
        ...toSkipTake(page),
      }),
      this.db.checkoutSession.count({ where }),
    ]);
    return { rows, total };
  }

  async update(
    id: string,
    data: Prisma.CheckoutSessionUncheckedUpdateInput,
  ): Promise<CheckoutSessionWithRefs> {
    return this.db.checkoutSession.update({ where: { id }, data, ...withRefs });
  }

  async findExpiredOpen(limit: number): Promise<CheckoutSessionWithRefs[]> {
    return this.db.checkoutSession.findMany({
      where: { status: 'OPEN', expiresAt: { lt: new Date() } },
      ...withRefs,
      orderBy: { expiresAt: 'asc' },
      take: limit,
    });
  }
}
