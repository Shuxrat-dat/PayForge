import { Router } from 'express';

import { merchantAuth } from '@/middleware/merchant-auth';
import { validate } from '@/middleware/validate';

import { type AuditController } from './audit.controller';
import { auditListQuery } from './audit.schemas';

export function auditRoutes(controller: AuditController): Router {
  const router = Router();
  router.get('/', merchantAuth(), validate({ query: auditListQuery }), controller.list);
  return router;
}
