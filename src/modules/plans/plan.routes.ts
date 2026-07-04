import { Router } from 'express';
import { z } from 'zod';

import { merchantAuth } from '@/middleware/merchant-auth';
import { validate } from '@/middleware/validate';
import { asyncHandler } from '@/shared/async-handler';
import { paginationQuery } from '@/shared/pagination';

import { type PlanService } from './plan.service';

const createBody = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  amount: z.coerce.bigint().positive(),
  currency: z.string().length(3),
  interval: z.enum(['DAY', 'WEEK', 'MONTH', 'YEAR']),
  intervalCount: z.number().int().min(1).max(52).optional(),
  trialPeriodDays: z.number().int().min(0).max(365).optional(),
});

const listQuery = paginationQuery.extend({
  active: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
});

export function planRoutes(service: PlanService): Router {
  const router = Router();
  router.use(merchantAuth());

  router.post(
    '/',
    validate({ body: createBody }),
    asyncHandler(async (req, res) => {
      const plan = await service.create(req.merchantId!, req.body);
      res.status(201).json({ data: plan });
    }),
  );

  router.get(
    '/',
    validate({ query: listQuery }),
    asyncHandler(async (req, res) => {
      const { page, pageSize, active } = req.query as unknown as {
        page: number;
        pageSize: number;
        active: boolean;
      };
      const result = await service.list(req.merchantId!, active, { page, pageSize });
      res.json(result);
    }),
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const plan = await service.get(req.params.id as string, req.merchantId!);
      res.json({ data: plan });
    }),
  );

  router.post(
    '/:id/deactivate',
    asyncHandler(async (req, res) => {
      const plan = await service.deactivate(req.params.id as string, req.merchantId!);
      res.json({ data: plan });
    }),
  );

  return router;
}
