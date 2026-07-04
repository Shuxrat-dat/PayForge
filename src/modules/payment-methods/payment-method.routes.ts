import { Router } from 'express';

import { merchantAuth } from '@/middleware/merchant-auth';
import { asyncHandler } from '@/shared/async-handler';

import { type PaymentMethodService } from './payment-method.service';

export function paymentMethodRoutes(service: PaymentMethodService): Router {
  const router = Router();
  router.use(merchantAuth());

  router.post(
    '/:id/detach',
    asyncHandler(async (req, res) => {
      await service.detach(req.params.id as string, req.merchantId!);
      res.status(204).send();
    }),
  );

  router.post(
    '/:id/set-default',
    asyncHandler(async (req, res) => {
      const method = await service.setDefault(req.params.id as string, req.merchantId!);
      res.json({ data: method });
    }),
  );

  return router;
}
