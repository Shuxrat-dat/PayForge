import { Router } from 'express';
import { z } from 'zod';

import { merchantAuth } from '@/middleware/merchant-auth';
import { validate } from '@/middleware/validate';
import { asyncHandler } from '@/shared/async-handler';
import { paginationQuery } from '@/shared/pagination';

import { type DisputeService } from './dispute.service';

const evidenceBody = z.object({
  evidenceText: z.string().min(20).max(5000),
});

const listQuery = paginationQuery.extend({
  status: z.enum(['NEEDS_RESPONSE', 'UNDER_REVIEW', 'WON', 'LOST']).optional(),
});

export function disputeRoutes(service: DisputeService): Router {
  const router = Router();
  router.use(merchantAuth());

  router.get(
    '/',
    validate({ query: listQuery }),
    asyncHandler(async (req, res) => {
      const { page, pageSize, status } = req.query as unknown as {
        page: number;
        pageSize: number;
        status?: 'NEEDS_RESPONSE' | 'UNDER_REVIEW' | 'WON' | 'LOST';
      };
      const result = await service.list(
        { merchantId: req.merchantId!, status },
        { page, pageSize },
      );
      res.json(result);
    }),
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const dispute = await service.get(req.params.id as string, req.merchantId!);
      res.json({ data: dispute });
    }),
  );

  router.post(
    '/:id/evidence',
    validate({ body: evidenceBody }),
    asyncHandler(async (req, res) => {
      const { evidenceText } = req.body as { evidenceText: string };
      const dispute = await service.submitEvidence(
        req.params.id as string,
        req.merchantId!,
        evidenceText,
      );
      res.json({ data: dispute });
    }),
  );

  return router;
}
