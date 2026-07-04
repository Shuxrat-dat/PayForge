import { Router } from 'express';
import { z } from 'zod';

import { idempotency } from '@/middleware/idempotency';
import { merchantAuth } from '@/middleware/merchant-auth';
import { validate } from '@/middleware/validate';
import { asyncHandler } from '@/shared/async-handler';
import { paginationQuery } from '@/shared/pagination';

import { type PaymentMethodService } from '../payment-methods/payment-method.service';

import { type CustomerFilters } from './customer.repository';
import { type CustomerService } from './customer.service';

const customerBody = z.object({
  email: z.string().email().max(320),
  name: z.string().min(1).max(120).optional(),
  phone: z.string().min(5).max(30).optional(),
  description: z.string().max(500).optional(),
  metadata: z.record(z.unknown()).optional(),
});

const listQuery = paginationQuery.extend({
  email: z.string().email().optional(),
  search: z.string().max(100).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

const attachCardBody = z.object({
  cardNumber: z.string().regex(/^\d{12,19}$/, 'Card number must be 12-19 digits'),
  expMonth: z.number().int().min(1).max(12),
  expYear: z.number().int().min(2020).max(2100),
  cvc: z.string().regex(/^\d{3,4}$/),
  setDefault: z.boolean().optional(),
});

export function customerRoutes(
  customers: CustomerService,
  paymentMethods: PaymentMethodService,
): Router {
  const router = Router();
  router.use(merchantAuth());

  router.post(
    '/',
    idempotency(),
    validate({ body: customerBody }),
    asyncHandler(async (req, res) => {
      const customer = await customers.create(req.merchantId!, req.body);
      res.status(201).json({ data: customer });
    }),
  );

  router.get(
    '/',
    validate({ query: listQuery }),
    asyncHandler(async (req, res) => {
      const { page, pageSize, ...filters } = req.query as unknown as CustomerFilters & {
        page: number;
        pageSize: number;
      };
      const result = await customers.list(req.merchantId!, filters, { page, pageSize });
      res.json(result);
    }),
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const customer = await customers.get(req.params.id as string, req.merchantId!);
      res.json({ data: customer });
    }),
  );

  router.patch(
    '/:id',
    validate({ body: customerBody.partial() }),
    asyncHandler(async (req, res) => {
      const customer = await customers.update(req.params.id as string, req.merchantId!, req.body);
      res.json({ data: customer });
    }),
  );

  router.delete(
    '/:id',
    asyncHandler(async (req, res) => {
      await customers.delete(req.params.id as string, req.merchantId!);
      res.status(204).send();
    }),
  );

  router.post(
    '/:id/payment-methods',
    validate({ body: attachCardBody }),
    asyncHandler(async (req, res) => {
      const method = await paymentMethods.attach(
        req.params.id as string,
        req.merchantId!,
        req.body,
      );
      res.status(201).json({ data: method });
    }),
  );

  router.get(
    '/:id/payment-methods',
    asyncHandler(async (req, res) => {
      const methods = await paymentMethods.list(req.params.id as string, req.merchantId!);
      res.json({ data: methods });
    }),
  );

  return router;
}
