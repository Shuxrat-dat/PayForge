import { type Request } from 'express';

import { logger } from '@/config/logger';
import { type Paginated, paginated, type PageParams } from '@/shared/pagination';

import {
  type AuditLogFilters,
  type AuditRepository,
  type CreateAuditLogInput,
} from './audit.repository';

export interface AuditContext {
  actorType: CreateAuditLogInput['actorType'];
  actorId?: string;
  ipAddress?: string;
  userAgent?: string;
}

export function auditContextFromRequest(req: Request): AuditContext {
  if (req.user) {
    return {
      actorType: 'USER',
      actorId: req.user.id,
      ipAddress: req.ip,
      userAgent: req.header('user-agent'),
    };
  }
  if (req.apiKey) {
    return {
      actorType: 'API_KEY',
      actorId: req.apiKey.keyId,
      ipAddress: req.ip,
      userAgent: req.header('user-agent'),
    };
  }
  return { actorType: 'SYSTEM', ipAddress: req.ip, userAgent: req.header('user-agent') };
}

export class AuditService {
  constructor(private readonly repository: AuditRepository) {}

  record(entry: CreateAuditLogInput): void {
    this.repository.create(entry).catch((error: Error) => {
      logger.error('failed to write audit log', { action: entry.action, error: error.message });
    });
  }

  async list(filters: AuditLogFilters, page: PageParams): Promise<Paginated<AuditLogView>> {
    const { rows, total } = await this.repository.list(filters, page);
    return paginated(rows.map(serializeAuditLog), total, page);
  }
}

export interface AuditLogView {
  id: string;
  actorType: string;
  actorId: string | null;
  merchantId: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  ipAddress: string | null;
  metadata: unknown;
  createdAt: string;
}

function serializeAuditLog(log: {
  id: string;
  actorType: string;
  actorId: string | null;
  merchantId: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  ipAddress: string | null;
  metadata: unknown;
  createdAt: Date;
}): AuditLogView {
  return {
    id: log.id,
    actorType: log.actorType,
    actorId: log.actorId,
    merchantId: log.merchantId,
    action: log.action,
    resourceType: log.resourceType,
    resourceId: log.resourceId,
    ipAddress: log.ipAddress,
    metadata: log.metadata,
    createdAt: log.createdAt.toISOString(),
  };
}
