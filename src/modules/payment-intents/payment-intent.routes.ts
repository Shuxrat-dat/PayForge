import { Router } from 'express';
import { z } from 'zod';

import { idempotency } from '@/middleware/idempotency';
import { merchantAuth } from '@/middleware/merchant-auth';
import { apiLimiter, byApiKeyOrIp, rateLimit } from '@/middleware/rate-limit';
import { validate } from '@/middleware/validate';
import { asyncHandler } from '@/shared/async-handler';
import { paginationQuery } from '@/shared/pagination';

import { type PaymentIntentFilters } from './payment-intent.repository';
import { type PaymentIntentService } from './payment-intent.service';

const createBody = z.object({
  amount: z.coerce.bigint().positive(),
  currency: z.string().length(3),
  customerId: z.string().max(64).optional(),
  paymentMethodId: z.string().max(64).optional(),
  description: z.string().max(500).optional(),
  statementDescriptor: z.string().min(5).max(22).optional(),
  metadata: z.record(z.unknown()).optional(),
});

const confirmBody = z.object({
  paymentMethodId: z.string().max(64).optional(),
});

const listQuery = paginationQuery.extend({
  status: z
    .enum([
      'REQUIRES_PAYMENT_METHOD',
      'REQUIRES_CONFIRMATION',
      'PROCESSING',
      'SUCCEEDED',
      'CANCELED',
      'FAILED',
    ])
    .optional(),
  customerId: z.string().max(64).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  search: z.string().max(100).optional(),
});

export function paymentIntentRoutes(service: PaymentIntentService): Router {
  const router = Router();
  router.use(merchantAuth(), rateLimit(apiLimiter, byApiKeyOrIp));

  router.post(
    '/',
    idempotency(),
    validate({ body: createBody }),
    asyncHandler(async (req, res) => {
      const intent = await service.create(req.merchantId!, req.body);
      res.status(201).json({ data: intent });
    }),
  );

  router.get(
    '/',
    validate({ query: listQuery }),
    asyncHandler(async (req, res) => {
      const { page, pageSize, ...filters } = req.query as unknown as PaymentIntentFilters & {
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
      const intent = await service.get(req.params.id as string, req.merchantId!);
      res.json({ data: intent });
    }),
  );

  router.post(
    '/:id/confirm',
    idempotency(),
    validate({ body: confirmBody }),
    asyncHandler(async (req, res) => {
      const { paymentMethodId } = req.body as { paymentMethodId?: string };
      const intent = await service.confirm(
        req.params.id as string,
        req.merchantId!,
        paymentMethodId,
      );
      res.json({ data: intent });
    }),
  );

  router.post(
    '/:id/cancel',
    asyncHandler(async (req, res) => {
      const intent = await service.cancel(req.params.id as string, req.merchantId!);
      res.json({ data: intent });
    }),
  );

  return router;
}
