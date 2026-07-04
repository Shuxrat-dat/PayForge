import { Router } from 'express';
import { z } from 'zod';

import { idempotency } from '@/middleware/idempotency';
import { merchantAuth } from '@/middleware/merchant-auth';
import { validate } from '@/middleware/validate';
import { asyncHandler } from '@/shared/async-handler';
import { paginationQuery } from '@/shared/pagination';

import { type SubscriptionFilters } from './subscription.repository';
import { type SubscriptionService } from './subscription.service';

const createBody = z.object({
  customerId: z.string().max(64),
  planId: z.string().max(64),
  paymentMethodId: z.string().max(64).optional(),
});

const cancelBody = z.object({
  atPeriodEnd: z.boolean().default(true),
});

const listQuery = paginationQuery.extend({
  status: z.enum(['TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELED', 'UNPAID']).optional(),
  customerId: z.string().max(64).optional(),
  planId: z.string().max(64).optional(),
});

export function subscriptionRoutes(service: SubscriptionService): Router {
  const router = Router();
  router.use(merchantAuth());

  router.post(
    '/',
    idempotency(),
    validate({ body: createBody }),
    asyncHandler(async (req, res) => {
      const subscription = await service.create(req.merchantId!, req.body);
      res.status(201).json({ data: subscription });
    }),
  );

  router.get(
    '/',
    validate({ query: listQuery }),
    asyncHandler(async (req, res) => {
      const { page, pageSize, ...filters } = req.query as unknown as SubscriptionFilters & {
        page: number;
        pageSize: number;
      };
      const result = await service.list(req.merchantId!, filters, { page, pageSize });
      res.json(result);
    }),
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const subscription = await service.get(req.params.id as string, req.merchantId!);
      res.json({ data: subscription });
    }),
  );

  router.post(
    '/:id/cancel',
    validate({ body: cancelBody }),
    asyncHandler(async (req, res) => {
      const { atPeriodEnd } = req.body as { atPeriodEnd: boolean };
      const subscription = await service.cancel(
        req.params.id as string,
        req.merchantId!,
        atPeriodEnd,
      );
      res.json({ data: subscription });
    }),
  );

  router.post(
    '/:id/resume',
    asyncHandler(async (req, res) => {
      const subscription = await service.resume(req.params.id as string, req.merchantId!);
      res.json({ data: subscription });
    }),
  );

  return router;
}
