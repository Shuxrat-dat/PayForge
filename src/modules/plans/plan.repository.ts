import { type Plan, type Prisma, type PrismaClient } from '@prisma/client';

import { type PageParams, toSkipTake } from '@/shared/pagination';

export class PlanRepository {
  constructor(private readonly db: PrismaClient) {}

  async create(data: Prisma.PlanUncheckedCreateInput): Promise<Plan> {
    return this.db.plan.create({ data });
  }

  async findByPublicId(publicId: string, merchantId: string): Promise<Plan | null> {
    return this.db.plan.findFirst({ where: { publicId, merchantId } });
  }

  async list(
    merchantId: string,
    activeOnly: boolean,
    page: PageParams,
  ): Promise<{ rows: Plan[]; total: number }> {
    const where: Prisma.PlanWhereInput = { merchantId, ...(activeOnly ? { active: true } : {}) };
    const [rows, total] = await this.db.$transaction([
      this.db.plan.findMany({ where, orderBy: { createdAt: 'desc' }, ...toSkipTake(page) }),
      this.db.plan.count({ where }),
    ]);
    return { rows, total };
  }

  async update(id: string, data: Prisma.PlanUncheckedUpdateInput): Promise<Plan> {
    return this.db.plan.update({ where: { id }, data });
  }

  async subscriptionCount(planId: string): Promise<number> {
    return this.db.subscription.count({
      where: { planId, status: { in: ['ACTIVE', 'TRIALING', 'PAST_DUE'] } },
    });
  }
}
