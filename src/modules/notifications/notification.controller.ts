import { type Request, type Response } from 'express';

import { asyncHandler } from '@/shared/async-handler';
import { type PageParams } from '@/shared/pagination';

import { type NotificationService } from './notification.service';

export class NotificationController {
  constructor(private readonly service: NotificationService) {}

  list = asyncHandler(async (req: Request, res: Response) => {
    const { page, pageSize, unread } = req.query as unknown as PageParams & { unread: boolean };
    const result = await this.service.list(req.user!.id, { page, pageSize }, unread);
    res.json(result);
  });

  unreadCount = asyncHandler(async (req: Request, res: Response) => {
    const count = await this.service.unreadCount(req.user!.id);
    res.json({ data: { count } });
  });

  markRead = asyncHandler(async (req: Request, res: Response) => {
    await this.service.markRead(req.params.id as string, req.user!.id);
    res.status(204).send();
  });

  markAllRead = asyncHandler(async (req: Request, res: Response) => {
    const count = await this.service.markAllRead(req.user!.id);
    res.json({ data: { updated: count } });
  });
}
