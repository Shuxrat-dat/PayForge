import { Router } from 'express';
import { z } from 'zod';

import { authenticate } from '@/middleware/authenticate';
import { merchantAuth } from '@/middleware/merchant-auth';
import { validate } from '@/middleware/validate';
import { asyncHandler } from '@/shared/async-handler';
import { SUPPORTED_CURRENCIES } from '@/shared/money';

import { type MerchantService } from './merchant.service';

const onboardBody = z.object({
  businessName: z.string().min(2).max(120),
  country: z.string().length(2),
  defaultCurrency: z
    .string()
    .length(3)
    .refine((value) => SUPPORTED_CURRENCIES.includes(value.toUpperCase()), {
      message: 'Unsupported currency',
    }),
  statementDescriptor: z.string().min(5).max(22).optional(),
  websiteUrl: z.string().url().max(2000).optional(),
});

const updateBody = z
  .object({
    businessName: z.string().min(2).max(120),
    statementDescriptor: z.string().min(5).max(22).nullable(),
    websiteUrl: z.string().url().max(2000).nullable(),
  })
  .partial();

export function merchantRoutes(service: MerchantService): Router {
  const router = Router();

  router.post(
    '/',
    authenticate(),
    validate({ body: onboardBody }),
    asyncHandler(async (req, res) => {
      const merchant = await service.onboard(req.user!.id, req.body);
      res.status(201).json({ data: merchant });
    }),
  );

  router.get(
    '/me',
    authenticate(),
    asyncHandler(async (req, res) => {
      const merchant = await service.getByOwner(req.user!.id);
      res.json({ data: merchant });
    }),
  );

  router.patch(
    '/me',
    authenticate(),
    validate({ body: updateBody }),
    asyncHandler(async (req, res) => {
      const merchant = await service.update(req.user!.id, req.body);
      res.json({ data: merchant });
    }),
  );

  router.get(
    '/me/dashboard',
    merchantAuth(),
    asyncHandler(async (req, res) => {
      const dashboard = await service.dashboard(req.merchantId!);
      res.json({ data: dashboard });
    }),
  );

  return router;
}
