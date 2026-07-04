import {
  type FraudAssessment,
  type FraudVerdict,
  type Prisma,
  type PrismaClient,
} from '@prisma/client';

import { type PageParams, toSkipTake } from '@/shared/pagination';

export class FraudRepository {
  constructor(private readonly db: PrismaClient) {}

  async create(data: Prisma.FraudAssessmentUncheckedCreateInput): Promise<FraudAssessment> {
    return this.db.fraudAssessment.create({ data });
  }

  async list(
    merchantId: string,
    verdict: FraudVerdict | undefined,
    page: PageParams,
  ): Promise<{
    rows: (FraudAssessment & { paymentIntent: { publicId: string } })[];
    total: number;
  }> {
    const where: Prisma.FraudAssessmentWhereInput = { merchantId, verdict };
    const [rows, total] = await this.db.$transaction([
      this.db.fraudAssessment.findMany({
        where,
        include: { paymentIntent: { select: { publicId: true } } },
        orderBy: { createdAt: 'desc' },
        ...toSkipTake(page),
      }),
      this.db.fraudAssessment.count({ where }),
    ]);
    return { rows, total };
  }
}
