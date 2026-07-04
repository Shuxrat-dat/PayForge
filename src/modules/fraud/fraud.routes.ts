import { Router } from 'express';
import { z } from 'zod';

import { merchantAuth } from '@/middleware/merchant-auth';
import { validate } from '@/middleware/validate';
import { asyncHandler } from '@/shared/async-handler';
import { paginationQuery } from '@/shared/pagination';

import { type FraudService } from './fraud.service';

const listQuery = paginationQuery.extend({
  verdict: z.enum(['ALLOW', 'REVIEW', 'BLOCK']).optional(),
});

export function fraudRoutes(service: FraudService): Router {
  const router = Router();
  router.get(
    '/',
    merchantAuth(),
    validate({ query: listQuery }),
    asyncHandler(async (req, res) => {
      const { page, pageSize, verdict } = req.query as unknown as {
        page: number;
        pageSize: number;
        verdict?: 'ALLOW' | 'REVIEW' | 'BLOCK';
      };
      const result = await service.list(req.merchantId!, verdict, { page, pageSize });
      res.json(result);
    }),
  );
  return router;
}
