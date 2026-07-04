import { Prisma, type InvoiceStatus, type PrismaClient } from '@prisma/client';

import { type PageParams, toSkipTake } from '@/shared/pagination';

const withRefs = Prisma.validator<Prisma.InvoiceDefaultArgs>()({
  include: {
    lineItems: true,
    customer: { select: { id: true, publicId: true, email: true, name: true } },
    subscription: {
      select: { id: true, publicId: true, defaultPaymentMethodId: true, plan: true },
    },
    paymentIntent: { select: { publicId: true, status: true } },
  },
});

export type InvoiceWithRefs = Prisma.InvoiceGetPayload<typeof withRefs>;

export interface InvoiceFilters {
  status?: InvoiceStatus;
  customerId?: string;
  subscriptionId?: string;
}

export class InvoiceRepository {
  constructor(private readonly db: PrismaClient) {}

  async create(
    data: Prisma.InvoiceUncheckedCreateInput & {
      lines: { description: string; quantity: number; unitAmount: bigint; amount: bigint }[];
    },
  ): Promise<InvoiceWithRefs> {
    const { lines, ...invoice } = data;
    return this.db.invoice.create({
      data: { ...invoice, lineItems: { create: lines } },
      ...withRefs,
    });
  }

  async findByPublicId(publicId: string, merchantId: string): Promise<InvoiceWithRefs | null> {
    return this.db.invoice.findFirst({ where: { publicId, merchantId }, ...withRefs });
  }

  async findById(id: string): Promise<InvoiceWithRefs | null> {
    return this.db.invoice.findUnique({ where: { id }, ...withRefs });
  }

  async list(
    merchantId: string,
    filters: InvoiceFilters,
    page: PageParams,
  ): Promise<{ rows: InvoiceWithRefs[]; total: number }> {
    const where: Prisma.InvoiceWhereInput = {
      merchantId,
      status: filters.status,
      customer: filters.customerId ? { publicId: filters.customerId } : undefined,
      subscription: filters.subscriptionId ? { publicId: filters.subscriptionId } : undefined,
    };
    const [rows, total] = await this.db.$transaction([
      this.db.invoice.findMany({
        where,
        ...withRefs,
        orderBy: { createdAt: 'desc' },
        ...toSkipTake(page),
      }),
      this.db.invoice.count({ where }),
    ]);
    return { rows, total };
  }

  async update(
    id: string,
    data: Prisma.InvoiceUncheckedUpdateInput,
    tx?: Prisma.TransactionClient,
  ): Promise<InvoiceWithRefs> {
    return (tx ?? this.db).invoice.update({ where: { id }, data, ...withRefs });
  }

  async countWithNumberPrefix(merchantId: string, prefix: string): Promise<number> {
    return this.db.invoice.count({
      where: { merchantId, number: { startsWith: prefix } },
    });
  }

  async existsOpenForSubscription(subscriptionId: string): Promise<boolean> {
    const count = await this.db.invoice.count({
      where: { subscriptionId, status: 'OPEN' },
    });
    return count > 0;
  }

  async findDueForDunning(limit: number): Promise<InvoiceWithRefs[]> {
    return this.db.invoice.findMany({
      where: { status: 'OPEN', nextPaymentAttemptAt: { lte: new Date() } },
      ...withRefs,
      orderBy: { nextPaymentAttemptAt: 'asc' },
      take: limit,
    });
  }
}
