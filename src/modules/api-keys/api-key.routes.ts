import { Router } from 'express';
import { z } from 'zod';

import { dashboardMerchantAuth } from '@/middleware/merchant-auth';
import { validate } from '@/middleware/validate';
import { asyncHandler } from '@/shared/async-handler';

import { type ApiKeyService } from './api-key.service';

const createBody = z.object({
  name: z.string().min(1).max(100),
  type: z.enum(['SECRET', 'PUBLISHABLE']),
  expiresAt: z.coerce.date().min(new Date()).optional(),
});

export function apiKeyRoutes(service: ApiKeyService): Router {
  const router = Router();
  router.use(dashboardMerchantAuth());

  router.post(
    '/',
    validate({ body: createBody }),
    asyncHandler(async (req, res) => {
      const apiKey = await service.create(req.merchantId!, req.user!.id, req.body);
      res.status(201).json({ data: apiKey });
    }),
  );

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const keys = await service.list(req.merchantId!);
      res.json({ data: keys });
    }),
  );

  router.post(
    '/:id/revoke',
    asyncHandler(async (req, res) => {
      const apiKey = await service.revoke(req.params.id as string, req.merchantId!, req.user!.id);
      res.json({ data: apiKey });
    }),
  );

  router.post(
    '/:id/roll',
    asyncHandler(async (req, res) => {
      const apiKey = await service.roll(req.params.id as string, req.merchantId!, req.user!.id);
      res.status(201).json({ data: apiKey });
    }),
  );

  return router;
}
