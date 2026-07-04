import { Router } from 'express';
import { z } from 'zod';

import { idempotency } from '@/middleware/idempotency';
import { merchantAuth } from '@/middleware/merchant-auth';
import { validate } from '@/middleware/validate';
import { asyncHandler } from '@/shared/async-handler';
import { paginationQuery } from '@/shared/pagination';

import { type RefundFilters } from './refund.repository';
import { type RefundService } from './refund.service';

const createBody = z.object({
  paymentIntentId: z.string().max(64),
  amount: z.coerce.bigint().positive().optional(),
  reason: z.enum(['DUPLICATE', 'FRAUDULENT', 'REQUESTED_BY_CUSTOMER', 'OTHER']).optional(),
});

const listQuery = paginationQuery.extend({
  status: z.enum(['PENDING', 'SUCCEEDED', 'FAILED']).optional(),
  paymentIntentId: z.string().max(64).optional(),
});

export function refundRoutes(service: RefundService): Router {
  const router = Router();
  router.use(merchantAuth());

  router.post(
    '/',
    idempotency(),
    validate({ body: createBody }),
    asyncHandler(async (req, res) => {
      const refund = await service.create(req.merchantId!, req.body);
      res.status(201).json({ data: refund });
    }),
  );

  router.get(
    '/',
    validate({ query: listQuery }),
    asyncHandler(async (req, res) => {
      const { page, pageSize, ...filters } = req.query as unknown as RefundFilters & {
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
      const refund = await service.get(req.params.id as string, req.merchantId!);
      res.json({ data: refund });
    }),
  );

  return router;
}
