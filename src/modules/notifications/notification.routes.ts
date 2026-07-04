import { Router } from 'express';
import { z } from 'zod';

import { authenticate } from '@/middleware/authenticate';
import { validate } from '@/middleware/validate';
import { paginationQuery } from '@/shared/pagination';

import { type NotificationController } from './notification.controller';

const listQuery = paginationQuery.extend({
  unread: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
});

export function notificationRoutes(controller: NotificationController): Router {
  const router = Router();
  router.use(authenticate());
  router.get('/', validate({ query: listQuery }), controller.list);
  router.get('/unread-count', controller.unreadCount);
  router.post('/:id/read', controller.markRead);
  router.post('/read-all', controller.markAllRead);
  return router;
}
