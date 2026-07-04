import { type Notification } from '@prisma/client';

import { QUEUES, type MessageBus, type NotificationJob } from '@/queues/contracts';
import { NotFoundError } from '@/shared/errors';
import { type Paginated, paginated, type PageParams } from '@/shared/pagination';

import { type NotificationRepository } from './notification.repository';

export class NotificationService {
  constructor(
    private readonly repository: NotificationRepository,
    private readonly bus: MessageBus,
  ) {}

  async dispatch(job: NotificationJob): Promise<void> {
    await this.bus.publish(QUEUES.notification, job);
  }

  async persist(job: NotificationJob): Promise<Notification> {
    return this.repository.create(job);
  }

  async list(
    userId: string,
    page: PageParams,
    unreadOnly: boolean,
  ): Promise<Paginated<NotificationView>> {
    const { rows, total } = await this.repository.listForUser(userId, page, unreadOnly);
    return paginated(rows.map(serializeNotification), total, page);
  }

  async unreadCount(userId: string): Promise<number> {
    return this.repository.countUnread(userId);
  }

  async markRead(id: string, userId: string): Promise<void> {
    const updated = await this.repository.markRead(id, userId);
    if (updated === 0) {
      throw new NotFoundError('notification', id);
    }
  }

  async markAllRead(userId: string): Promise<number> {
    return this.repository.markAllRead(userId);
  }
}

export interface NotificationView {
  id: string;
  type: string;
  title: string;
  body: string;
  data: unknown;
  readAt: string | null;
  createdAt: string;
}

function serializeNotification(notification: Notification): NotificationView {
  return {
    id: notification.id,
    type: notification.type,
    title: notification.title,
    body: notification.body,
    data: notification.data,
    readAt: notification.readAt?.toISOString() ?? null,
    createdAt: notification.createdAt.toISOString(),
  };
}
