import { Router } from 'express';
import { z } from 'zod';

import { idempotency } from '@/middleware/idempotency';
import { merchantAuth } from '@/middleware/merchant-auth';
import { publicLimiter, rateLimit } from '@/middleware/rate-limit';
import { validate } from '@/middleware/validate';
import { asyncHandler } from '@/shared/async-handler';
import { paginationQuery } from '@/shared/pagination';

import { type CheckoutService } from './checkout.service';

const createBody = z.object({
  currency: z.string().length(3),
  successUrl: z.string().url().max(2000),
  cancelUrl: z.string().url().max(2000),
  customerId: z.string().max(64).optional(),
  customerEmail: z.string().email().optional(),
  expiresInMinutes: z.number().int().min(30).max(1440).optional(),
  metadata: z.record(z.unknown()).optional(),
  lineItems: z
    .array(
      z.object({
        name: z.string().min(1).max(200),
        description: z.string().max(500).optional(),
        unitAmount: z.coerce.bigint().positive(),
        quantity: z.number().int().min(1).max(999),
      }),
    )
    .min(1)
    .max(50),
});

const completeBody = z.object({
  cardNumber: z.string().regex(/^\d{12,19}$/),
  expMonth: z.number().int().min(1).max(12),
  expYear: z.number().int().min(2020).max(2100),
  cvc: z.string().regex(/^\d{3,4}$/),
  email: z.string().email().optional(),
  name: z.string().max(120).optional(),
});

const listQuery = paginationQuery.extend({
  status: z.enum(['OPEN', 'COMPLETE', 'EXPIRED']).optional(),
});

export function checkoutRoutes(service: CheckoutService): Router {
  const router = Router();

  router.post(
    '/sessions',
    merchantAuth(),
    idempotency(),
    validate({ body: createBody }),
    asyncHandler(async (req, res) => {
      const session = await service.create(req.merchantId!, req.body);
      res.status(201).json({ data: session });
    }),
  );

  router.get(
    '/sessions',
    merchantAuth(),
    validate({ query: listQuery }),
    asyncHandler(async (req, res) => {
      const { page, pageSize, status } = req.query as unknown as {
        page: number;
        pageSize: number;
        status?: 'OPEN' | 'COMPLETE' | 'EXPIRED';
      };
      const result = await service.list(req.merchantId!, status, { page, pageSize });
      res.json(result);
    }),
  );

  router.get(
    '/sessions/:id',
    merchantAuth(),
    asyncHandler(async (req, res) => {
      const session = await service.getForMerchant(req.params.id as string, req.merchantId!);
      res.json({ data: session });
    }),
  );

  // Public endpoints consumed by the hosted payment page. No authentication:
  // possession of the session id is the credential, mirroring how hosted
  // checkout links work in the real world.
  router.get(
    '/public/:id',
    rateLimit(publicLimiter),
    asyncHandler(async (req, res) => {
      const session = await service.getPublic(req.params.id as string);
      res.json({ data: session });
    }),
  );

  router.post(
    '/public/:id/complete',
    rateLimit(publicLimiter),
    validate({ body: completeBody }),
    asyncHandler(async (req, res) => {
      const session = await service.complete(req.params.id as string, req.body);
      res.status(202).json({ data: session });
    }),
  );

  return router;
}
