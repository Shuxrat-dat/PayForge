import { z } from 'zod';

import { paginationQuery } from '@/shared/pagination';

import { WEBHOOK_EVENT_TYPES } from './webhook-events';

const eventTypeList = z
  .array(z.union([z.enum(WEBHOOK_EVENT_TYPES), z.literal('*')]))
  .min(1)
  .max(WEBHOOK_EVENT_TYPES.length);

export const createEndpointBody = z.object({
  url: z.string().url().max(2000),
  description: z.string().max(500).optional(),
  enabledEvents: eventTypeList.default(['*']),
});

export const updateEndpointBody = z
  .object({
    url: z.string().url().max(2000),
    description: z.string().max(500).nullable(),
    enabledEvents: eventTypeList,
    status: z.enum(['ENABLED', 'DISABLED']),
  })
  .partial();

export const eventListQuery = paginationQuery.extend({
  type: z.enum(WEBHOOK_EVENT_TYPES).optional(),
});

export const deliveryListQuery = paginationQuery.extend({
  endpointId: z.string().max(64).optional(),
  status: z.enum(['PENDING', 'RETRYING', 'SUCCEEDED', 'FAILED']).optional(),
});

export type CreateEndpointBody = z.infer<typeof createEndpointBody>;
export type UpdateEndpointBody = z.infer<typeof updateEndpointBody>;
