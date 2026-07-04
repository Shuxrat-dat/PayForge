import { type Request, type Response } from 'express';

import { asyncHandler } from '@/shared/async-handler';

import { type AuditListQuery } from './audit.schemas';
import { type AuditService } from './audit.service';

export class AuditController {
  constructor(private readonly service: AuditService) {}

  list = asyncHandler(async (req: Request, res: Response) => {
    const { page, pageSize, ...filters } = req.query as unknown as AuditListQuery;
    const result = await this.service.list(
      { ...filters, merchantId: req.merchantId },
      { page, pageSize },
    );
    res.json(result);
  });
}
