import { type Customer, type Prisma, type PrismaClient } from '@prisma/client';

import { type PageParams, toSkipTake } from '@/shared/pagination';

export interface CustomerFilters {
  email?: string;
  search?: string;
  from?: Date;
  to?: Date;
}

export class CustomerRepository {
  constructor(private readonly db: PrismaClient) {}

  async create(data: Prisma.CustomerUncheckedCreateInput): Promise<Customer> {
    return this.db.customer.create({ data });
  }

  async findByPublicId(publicId: string, merchantId: string): Promise<Customer | null> {
    return this.db.customer.findFirst({
      where: { publicId, merchantId, deletedAt: null },
    });
  }

  async findByEmail(merchantId: string, email: string): Promise<Customer | null> {
    return this.db.customer.findFirst({
      where: { merchantId, email, deletedAt: null },
      orderBy: { createdAt: 'asc' },
    });
  }

  async list(
    merchantId: string,
    filters: CustomerFilters,
    page: PageParams,
  ): Promise<{ rows: Customer[]; total: number }> {
    const where: Prisma.CustomerWhereInput = {
      merchantId,
      deletedAt: null,
      email: filters.email,
      createdAt: { gte: filters.from, lte: filters.to },
      ...(filters.search
        ? {
            OR: [
              { email: { contains: filters.search, mode: 'insensitive' } },
              { name: { contains: filters.search, mode: 'insensitive' } },
              { publicId: filters.search },
            ],
          }
        : {}),
    };
    const [rows, total] = await this.db.$transaction([
      this.db.customer.findMany({ where, orderBy: { createdAt: 'desc' }, ...toSkipTake(page) }),
      this.db.customer.count({ where }),
    ]);
    return { rows, total };
  }

  async update(id: string, data: Prisma.CustomerUncheckedUpdateInput): Promise<Customer> {
    return this.db.customer.update({ where: { id }, data });
  }

  async softDelete(id: string): Promise<void> {
    await this.db.customer.update({ where: { id }, data: { deletedAt: new Date() } });
  }
}
