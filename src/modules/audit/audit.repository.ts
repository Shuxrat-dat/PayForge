import { type ActorType, type AuditLog, type Prisma, type PrismaClient } from '@prisma/client';

import { type PageParams, toSkipTake } from '@/shared/pagination';

export interface AuditLogFilters {
  merchantId?: string;
  actorType?: ActorType;
  actorId?: string;
  action?: string;
  resourceType?: string;
  resourceId?: string;
  from?: Date;
  to?: Date;
}

export interface CreateAuditLogInput {
  actorType: ActorType;
  actorId?: string;
  merchantId?: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  ipAddress?: string;
  userAgent?: string;
  metadata?: Record<string, unknown>;
}

export class AuditRepository {
  constructor(private readonly db: PrismaClient) {}

  async create(input: CreateAuditLogInput): Promise<AuditLog> {
    return this.db.auditLog.create({
      data: {
        ...input,
        metadata: input.metadata as Prisma.InputJsonValue | undefined,
      },
    });
  }

  async list(
    filters: AuditLogFilters,
    page: PageParams,
  ): Promise<{ rows: AuditLog[]; total: number }> {
    const where: Prisma.AuditLogWhereInput = {
      merchantId: filters.merchantId,
      actorType: filters.actorType,
      actorId: filters.actorId,
      action: filters.action,
      resourceType: filters.resourceType,
      resourceId: filters.resourceId,
      createdAt: {
        gte: filters.from,
        lte: filters.to,
      },
    };
    const [rows, total] = await this.db.$transaction([
      this.db.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...toSkipTake(page),
      }),
      this.db.auditLog.count({ where }),
    ]);
    return { rows, total };
  }
}
