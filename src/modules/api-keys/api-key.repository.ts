import { type ApiKey, type Prisma, type PrismaClient } from '@prisma/client';

export class ApiKeyRepository {
  constructor(private readonly db: PrismaClient) {}

  async create(data: Prisma.ApiKeyUncheckedCreateInput): Promise<ApiKey> {
    return this.db.apiKey.create({ data });
  }

  async list(merchantId: string): Promise<ApiKey[]> {
    return this.db.apiKey.findMany({
      where: { merchantId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findById(id: string, merchantId: string): Promise<ApiKey | null> {
    return this.db.apiKey.findFirst({ where: { id, merchantId } });
  }

  async revoke(id: string): Promise<ApiKey> {
    return this.db.apiKey.update({ where: { id }, data: { revokedAt: new Date() } });
  }
}
