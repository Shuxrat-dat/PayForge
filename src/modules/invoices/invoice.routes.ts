import { Router } from 'express';
import { z } from 'zod';

import { idempotency } from '@/middleware/idempotency';
import { merchantAuth } from '@/middleware/merchant-auth';
import { validate } from '@/middleware/validate';
import { asyncHandler } from '@/shared/async-handler';
import { paginationQuery } from '@/shared/pagination';

import { type InvoiceFilters } from './invoice.repository';
import { type InvoiceService } from './invoice.service';

const createBody = z.object({
  customerId: z.string().max(64),
  currency: z.string().length(3),
  description: z.string().max(500).optional(),
  dueDate: z.coerce.date().optional(),
  finalize: z.boolean().optional(),
  lineItems: z
    .array(
      z.object({
        description: z.string().min(1).max(300),
        quantity: z.number().int().min(1).max(10_000),
        unitAmount: z.coerce.bigint().positive(),
      }),
    )
    .min(1)
    .max(50),
});

const listQuery = paginationQuery.extend({
  status: z.enum(['DRAFT', 'OPEN', 'PAID', 'VOID', 'UNCOLLECTIBLE']).optional(),
  customerId: z.string().max(64).optional(),
  subscriptionId: z.string().max(64).optional(),
});

export function invoiceRoutes(service: InvoiceService): Router {
  const router = Router();
  router.use(merchantAuth());

  router.post(
    '/',
    idempotency(),
    validate({ body: createBody }),
    asyncHandler(async (req, res) => {
      const invoice = await service.create(req.merchantId!, req.body);
      res.status(201).json({ data: invoice });
    }),
  );

  router.get(
    '/',
    validate({ query: listQuery }),
    asyncHandler(async (req, res) => {
      const { page, pageSize, ...filters } = req.query as unknown as InvoiceFilters & {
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
      const invoice = await service.get(req.params.id as string, req.merchantId!);
      res.json({ data: invoice });
    }),
  );

  router.post(
    '/:id/finalize',
    asyncHandler(async (req, res) => {
      const invoice = await service.finalize(req.params.id as string, req.merchantId!);
      res.json({ data: invoice });
    }),
  );

  router.post(
    '/:id/pay',
    asyncHandler(async (req, res) => {
      const invoice = await service.pay(req.params.id as string, req.merchantId!);
      res.status(202).json({ data: invoice });
    }),
  );

  router.post(
    '/:id/void',
    asyncHandler(async (req, res) => {
      const invoice = await service.void(req.params.id as string, req.merchantId!);
      res.json({ data: invoice });
    }),
  );

  return router;
}
