import { Router } from 'express';
import { z } from 'zod';

import { merchantAuth } from '@/middleware/merchant-auth';
import { validate } from '@/middleware/validate';
import { asyncHandler } from '@/shared/async-handler';
import { paginationQuery } from '@/shared/pagination';

import { type TransactionFilters } from './transaction.repository';
import { type TransactionService } from './transaction.service';

const listQuery = paginationQuery.extend({
  type: z
    .enum(['CHARGE', 'REFUND', 'FEE', 'TOP_UP', 'TRANSFER', 'ADJUSTMENT', 'DISPUTE'])
    .optional(),
  status: z.enum(['PENDING', 'SUCCEEDED', 'FAILED']).optional(),
  currency: z.string().length(3).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  search: z.string().max(100).optional(),
});

export function transactionRoutes(service: TransactionService): Router {
  const router = Router();
  router.get(
    '/',
    merchantAuth(),
    validate({ query: listQuery }),
    asyncHandler(async (req, res) => {
      const { page, pageSize, ...filters } = req.query as unknown as TransactionFilters & {
        page: number;
        pageSize: number;
      };
      const result = await service.list(req.merchantId!, filters, { page, pageSize });
      res.json(result);
    }),
  );
  return router;
}
