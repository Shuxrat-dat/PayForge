import { type PaymentMethod, type Prisma, type PrismaClient } from '@prisma/client';

export class PaymentMethodRepository {
  constructor(private readonly db: PrismaClient) {}

  async create(data: Prisma.PaymentMethodUncheckedCreateInput): Promise<PaymentMethod> {
    return this.db.paymentMethod.create({ data });
  }

  async findById(id: string): Promise<PaymentMethod | null> {
    return this.db.paymentMethod.findUnique({ where: { id } });
  }

  async findByPublicId(publicId: string): Promise<PaymentMethod | null> {
    return this.db.paymentMethod.findUnique({ where: { publicId } });
  }

  async findByPublicIdForMerchant(
    publicId: string,
    merchantId: string,
  ): Promise<PaymentMethod | null> {
    return this.db.paymentMethod.findFirst({
      where: { publicId, customer: { merchantId, deletedAt: null } },
    });
  }

  async listForCustomer(customerId: string): Promise<PaymentMethod[]> {
    return this.db.paymentMethod.findMany({
      where: { customerId, detachedAt: null },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async findDefaultForCustomer(customerId: string): Promise<PaymentMethod | null> {
    return this.db.paymentMethod.findFirst({
      where: { customerId, detachedAt: null, isDefault: true },
    });
  }

  async clearDefault(customerId: string): Promise<void> {
    await this.db.paymentMethod.updateMany({
      where: { customerId, isDefault: true },
      data: { isDefault: false },
    });
  }

  async setDefault(id: string): Promise<PaymentMethod> {
    return this.db.paymentMethod.update({ where: { id }, data: { isDefault: true } });
  }

  async detach(id: string): Promise<PaymentMethod> {
    return this.db.paymentMethod.update({
      where: { id },
      data: { detachedAt: new Date(), isDefault: false },
    });
  }

  async countCustomersUsingFingerprint(merchantId: string, fingerprint: string): Promise<number> {
    const rows = await this.db.paymentMethod.groupBy({
      by: ['customerId'],
      where: { fingerprint, customer: { merchantId } },
    });
    return rows.length;
  }
}
