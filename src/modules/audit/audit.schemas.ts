import { z } from 'zod';

import { paginationQuery } from '@/shared/pagination';

export const auditListQuery = paginationQuery.extend({
  action: z.string().max(100).optional(),
  resourceType: z.string().max(50).optional(),
  resourceId: z.string().max(64).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export type AuditListQuery = z.infer<typeof auditListQuery>;
