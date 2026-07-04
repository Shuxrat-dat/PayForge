import { Prisma, type MerchantStatus, type PrismaClient, type UserStatus } from '@prisma/client';

import { type PageParams, toSkipTake } from '@/shared/pagination';

const userWithRefs = Prisma.validator<Prisma.UserDefaultArgs>()({
  include: {
    roles: { include: { role: { select: { name: true } } } },
    merchant: { select: { publicId: true, businessName: true, status: true } },
  },
});

const merchantWithOwner = Prisma.validator<Prisma.MerchantDefaultArgs>()({
  include: { owner: { select: { id: true, email: true, firstName: true, lastName: true } } },
});

export type AdminUserRow = Prisma.UserGetPayload<typeof userWithRefs>;
export type AdminMerchantRow = Prisma.MerchantGetPayload<typeof merchantWithOwner>;

export interface UserFilters {
  search?: string;
  status?: UserStatus;
}

export interface MerchantAdminFilters {
  search?: string;
  status?: MerchantStatus;
}

export class AdminRepository {
  constructor(private readonly db: PrismaClient) {}

  async listUsers(
    filters: UserFilters,
    page: PageParams,
  ): Promise<{ rows: AdminUserRow[]; total: number }> {
    const where: Prisma.UserWhereInput = {
      status: filters.status,
      ...(filters.search
        ? {
            OR: [
              { email: { contains: filters.search, mode: 'insensitive' } },
              { firstName: { contains: filters.search, mode: 'insensitive' } },
              { lastName: { contains: filters.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [rows, total] = await this.db.$transaction([
      this.db.user.findMany({
        where,
        ...userWithRefs,
        orderBy: { createdAt: 'desc' },
        ...toSkipTake(page),
      }),
      this.db.user.count({ where }),
    ]);
    return { rows, total };
  }

  async findUserById(id: string): Promise<AdminUserRow | null> {
    return this.db.user.findUnique({ where: { id }, ...userWithRefs });
  }

  async updateUserStatus(id: string, status: UserStatus): Promise<AdminUserRow> {
    return this.db.user.update({ where: { id }, data: { status }, ...userWithRefs });
  }

  async listMerchants(
    filters: MerchantAdminFilters,
    page: PageParams,
  ): Promise<{ rows: AdminMerchantRow[]; total: number }> {
    const where: Prisma.MerchantWhereInput = {
      status: filters.status,
      ...(filters.search
        ? {
            OR: [
              { businessName: { contains: filters.search, mode: 'insensitive' } },
              { publicId: filters.search },
            ],
          }
        : {}),
    };
    const [rows, total] = await this.db.$transaction([
      this.db.merchant.findMany({
        where,
        ...merchantWithOwner,
        orderBy: { createdAt: 'desc' },
        ...toSkipTake(page),
      }),
      this.db.merchant.count({ where }),
    ]);
    return { rows, total };
  }

  async findMerchantByPublicId(publicId: string): Promise<AdminMerchantRow | null> {
    return this.db.merchant.findUnique({ where: { publicId }, ...merchantWithOwner });
  }

  async updateMerchantStatus(id: string, status: MerchantStatus): Promise<AdminMerchantRow> {
    return this.db.merchant.update({ where: { id }, data: { status }, ...merchantWithOwner });
  }

  async platformStats(since: Date) {
    const [users, merchantsByStatus, chargeVolume, openDisputes, failedWebhooks] =
      await Promise.all([
        this.db.user.count(),
        this.db.merchant.groupBy({ by: ['status'], _count: { _all: true } }),
        this.db.transaction.groupBy({
          by: ['currency'],
          where: { type: 'CHARGE', status: 'SUCCEEDED', createdAt: { gte: since } },
          _count: { _all: true },
          _sum: { amount: true, feeAmount: true },
        }),
        this.db.dispute.count({ where: { status: { in: ['NEEDS_RESPONSE', 'UNDER_REVIEW'] } } }),
        this.db.webhookDelivery.count({ where: { status: 'FAILED' } }),
      ]);
    return { users, merchantsByStatus, chargeVolume, openDisputes, failedWebhooks };
  }
}
