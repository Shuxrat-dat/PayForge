import { Router } from 'express';

import { merchantAuth } from '@/middleware/merchant-auth';
import { validate } from '@/middleware/validate';

import { type WebhookController } from './webhook.controller';
import {
  createEndpointBody,
  deliveryListQuery,
  eventListQuery,
  updateEndpointBody,
} from './webhook.schemas';

export function webhookRoutes(controller: WebhookController): Router {
  const router = Router();
  const requireMerchant = merchantAuth();

  // Auth is applied per-route (not via router.use) so this module can be
  // mounted at the API root without turning every unknown path into 401.

  router.post(
    '/webhook-endpoints',
    requireMerchant,
    validate({ body: createEndpointBody }),
    controller.createEndpoint,
  );
  router.get('/webhook-endpoints', requireMerchant, controller.listEndpoints);
  router.get('/webhook-endpoints/:id', requireMerchant, controller.getEndpoint);
  router.patch(
    '/webhook-endpoints/:id',
    requireMerchant,
    validate({ body: updateEndpointBody }),
    controller.updateEndpoint,
  );
  router.delete('/webhook-endpoints/:id', requireMerchant, controller.deleteEndpoint);

  router.get(
    '/webhook-events',
    requireMerchant,
    validate({ query: eventListQuery }),
    controller.listEvents,
  );
  router.get(
    '/webhook-deliveries',
    requireMerchant,
    validate({ query: deliveryListQuery }),
    controller.listDeliveries,
  );
  router.post('/webhook-deliveries/:id/retry', requireMerchant, controller.retryDelivery);

  return router;
}
