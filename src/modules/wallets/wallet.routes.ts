import { Router } from 'express';
import { z } from 'zod';

import { merchantAuth } from '@/middleware/merchant-auth';
import { validate } from '@/middleware/validate';
import { asyncHandler } from '@/shared/async-handler';
import { paginationQuery } from '@/shared/pagination';

import { type WalletService } from './wallet.service';

const currencyParams = z.object({ currency: z.string().length(3) });
const topUpBody = z.object({ amount: z.coerce.bigint().positive() });

export function walletRoutes(service: WalletService): Router {
  const router = Router();
  router.use(merchantAuth());

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const wallets = await service.getBalances(req.merchantId!);
      res.json({ data: wallets });
    }),
  );

  router.get(
    '/:currency/entries',
    validate({ params: currencyParams, query: paginationQuery }),
    asyncHandler(async (req, res) => {
      const { page, pageSize } = req.query as unknown as { page: number; pageSize: number };
      const result = await service.listEntries(req.merchantId!, req.params.currency as string, {
        page,
        pageSize,
      });
      res.json(result);
    }),
  );

  router.post(
    '/:currency/top-up',
    validate({ params: currencyParams, body: topUpBody }),
    asyncHandler(async (req, res) => {
      const { amount } = req.body as { amount: bigint };
      const wallet = await service.topUp(req.merchantId!, req.params.currency as string, amount);
      res.status(201).json({ data: wallet });
    }),
  );

  return router;
}
