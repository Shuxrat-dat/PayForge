import { type Merchant, type Prisma, type PrismaClient } from '@prisma/client';

export class MerchantRepository {
  constructor(private readonly db: PrismaClient) {}

  async create(data: Prisma.MerchantUncheckedCreateInput): Promise<Merchant> {
    return this.db.merchant.create({ data });
  }

  async findByOwnerId(ownerId: string): Promise<Merchant | null> {
    return this.db.merchant.findUnique({ where: { ownerId } });
  }

  async findById(id: string): Promise<Merchant | null> {
    return this.db.merchant.findUnique({ where: { id } });
  }

  async findByPublicId(publicId: string): Promise<Merchant | null> {
    return this.db.merchant.findUnique({ where: { publicId } });
  }

  async update(id: string, data: Prisma.MerchantUncheckedUpdateInput): Promise<Merchant> {
    return this.db.merchant.update({ where: { id }, data });
  }

  async paymentIntentStats(merchantId: string, since: Date) {
    return this.db.paymentIntent.groupBy({
      by: ['currency', 'status'],
      where: { merchantId, createdAt: { gte: since } },
      _count: { _all: true },
      _sum: { amount: true },
    });
  }

  async activeSubscriptionCount(merchantId: string): Promise<number> {
    return this.db.subscription.count({
      where: { merchantId, status: { in: ['ACTIVE', 'TRIALING', 'PAST_DUE'] } },
    });
  }

  async openDisputeCount(merchantId: string): Promise<number> {
    return this.db.dispute.count({
      where: { merchantId, status: { in: ['NEEDS_RESPONSE', 'UNDER_REVIEW'] } },
    });
  }

  async customerCount(merchantId: string): Promise<number> {
    return this.db.customer.count({ where: { merchantId, deletedAt: null } });
  }
}
