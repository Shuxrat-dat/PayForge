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
  router.use(merchantAuth());

  router.post(
    '/webhook-endpoints',
    validate({ body: createEndpointBody }),
    controller.createEndpoint,
  );
  router.get('/webhook-endpoints', controller.listEndpoints);
  router.get('/webhook-endpoints/:id', controller.getEndpoint);
  router.patch(
    '/webhook-endpoints/:id',
    validate({ body: updateEndpointBody }),
    controller.updateEndpoint,
  );
  router.delete('/webhook-endpoints/:id', controller.deleteEndpoint);

  router.get('/webhook-events', validate({ query: eventListQuery }), controller.listEvents);
  router.get(
    '/webhook-deliveries',
    validate({ query: deliveryListQuery }),
    controller.listDeliveries,
  );
  router.post('/webhook-deliveries/:id/retry', controller.retryDelivery);

  return router;
}
