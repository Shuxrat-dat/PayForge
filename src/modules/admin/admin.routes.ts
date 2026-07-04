import { Router } from 'express';
import { z } from 'zod';

import { authenticate } from '@/middleware/authenticate';
import { requireRole } from '@/middleware/authorize';
import { validate } from '@/middleware/validate';
import { asyncHandler } from '@/shared/async-handler';
import { paginationQuery } from '@/shared/pagination';

import { type AuditService } from '../audit/audit.service';
import { auditListQuery } from '../audit/audit.schemas';
import { type DisputeService } from '../disputes/dispute.service';

import { type AdminService } from './admin.service';

const userListQuery = paginationQuery.extend({
  search: z.string().max(100).optional(),
  status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
});

const merchantListQuery = paginationQuery.extend({
  search: z.string().max(100).optional(),
  status: z.enum(['PENDING', 'ACTIVE', 'SUSPENDED']).optional(),
});

const openDisputeBody = z.object({
  paymentIntentId: z.string().max(64),
  reason: z.enum([
    'FRAUDULENT',
    'PRODUCT_NOT_RECEIVED',
    'PRODUCT_UNACCEPTABLE',
    'DUPLICATE',
    'CREDIT_NOT_PROCESSED',
    'GENERAL',
  ]),
});

const resolveDisputeBody = z.object({
  outcome: z.enum(['WON', 'LOST']),
});

const disputeListQuery = paginationQuery.extend({
  status: z.enum(['NEEDS_RESPONSE', 'UNDER_REVIEW', 'WON', 'LOST']).optional(),
});

export function adminRoutes(
  admin: AdminService,
  disputes: DisputeService,
  audit: AuditService,
): Router {
  const router = Router();
  router.use(authenticate(), requireRole('admin'));

  router.get(
    '/stats',
    asyncHandler(async (_req, res) => {
      res.json({ data: await admin.platformStats() });
    }),
  );

  router.get(
    '/users',
    validate({ query: userListQuery }),
    asyncHandler(async (req, res) => {
      const { page, pageSize, ...filters } = req.query as unknown as {
        page: number;
        pageSize: number;
        search?: string;
        status?: 'ACTIVE' | 'SUSPENDED';
      };
      res.json(await admin.listUsers(filters, { page, pageSize }));
    }),
  );

  router.post(
    '/users/:id/suspend',
    asyncHandler(async (req, res) => {
      const user = await admin.setUserStatus(req.user!.id, req.params.id as string, 'SUSPENDED');
      res.json({ data: user });
    }),
  );

  router.post(
    '/users/:id/reinstate',
    asyncHandler(async (req, res) => {
      const user = await admin.setUserStatus(req.user!.id, req.params.id as string, 'ACTIVE');
      res.json({ data: user });
    }),
  );

  router.get(
    '/merchants',
    validate({ query: merchantListQuery }),
    asyncHandler(async (req, res) => {
      const { page, pageSize, ...filters } = req.query as unknown as {
        page: number;
        pageSize: number;
        search?: string;
        status?: 'PENDING' | 'ACTIVE' | 'SUSPENDED';
      };
      res.json(await admin.listMerchants(filters, { page, pageSize }));
    }),
  );

  router.post(
    '/merchants/:id/approve',
    asyncHandler(async (req, res) => {
      const merchant = await admin.setMerchantStatus(
        req.user!.id,
        req.params.id as string,
        'ACTIVE',
      );
      res.json({ data: merchant });
    }),
  );

  router.post(
    '/merchants/:id/suspend',
    asyncHandler(async (req, res) => {
      const merchant = await admin.setMerchantStatus(
        req.user!.id,
        req.params.id as string,
        'SUSPENDED',
      );
      res.json({ data: merchant });
    }),
  );

  router.get(
    '/disputes',
    validate({ query: disputeListQuery }),
    asyncHandler(async (req, res) => {
      const { page, pageSize, status } = req.query as unknown as {
        page: number;
        pageSize: number;
        status?: 'NEEDS_RESPONSE' | 'UNDER_REVIEW' | 'WON' | 'LOST';
      };
      res.json(await disputes.list({ status }, { page, pageSize }));
    }),
  );

  router.post(
    '/disputes',
    validate({ body: openDisputeBody }),
    asyncHandler(async (req, res) => {
      const { paymentIntentId, reason } = req.body as {
        paymentIntentId: string;
        reason: Parameters<DisputeService['open']>[2];
      };
      const dispute = await disputes.open(req.user!.id, paymentIntentId, reason);
      res.status(201).json({ data: dispute });
    }),
  );

  router.post(
    '/disputes/:id/resolve',
    validate({ body: resolveDisputeBody }),
    asyncHandler(async (req, res) => {
      const { outcome } = req.body as { outcome: 'WON' | 'LOST' };
      const dispute = await disputes.resolve(req.user!.id, req.params.id as string, outcome);
      res.json({ data: dispute });
    }),
  );

  router.get(
    '/audit-logs',
    validate({ query: auditListQuery }),
    asyncHandler(async (req, res) => {
      const { page, pageSize, ...filters } = req.query as unknown as {
        page: number;
        pageSize: number;
        action?: string;
        resourceType?: string;
        resourceId?: string;
        from?: Date;
        to?: Date;
      };
      res.json(await audit.list(filters, { page, pageSize }));
    }),
  );

  return router;
}
