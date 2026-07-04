import {
  type Notification,
  type NotificationType,
  type Prisma,
  type PrismaClient,
} from '@prisma/client';

import { type PageParams, toSkipTake } from '@/shared/pagination';

export interface CreateNotificationInput {
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  data?: Record<string, unknown>;
}

export class NotificationRepository {
  constructor(private readonly db: PrismaClient) {}

  async create(input: CreateNotificationInput): Promise<Notification> {
    return this.db.notification.create({
      data: { ...input, data: input.data as Prisma.InputJsonValue | undefined },
    });
  }

  async listForUser(
    userId: string,
    page: PageParams,
    unreadOnly: boolean,
  ): Promise<{ rows: Notification[]; total: number }> {
    const where: Prisma.NotificationWhereInput = {
      userId,
      ...(unreadOnly ? { readAt: null } : {}),
    };
    const [rows, total] = await this.db.$transaction([
      this.db.notification.findMany({ where, orderBy: { createdAt: 'desc' }, ...toSkipTake(page) }),
      this.db.notification.count({ where }),
    ]);
    return { rows, total };
  }

  async countUnread(userId: string): Promise<number> {
    return this.db.notification.count({ where: { userId, readAt: null } });
  }

  async markRead(id: string, userId: string): Promise<number> {
    const result = await this.db.notification.updateMany({
      where: { id, userId, readAt: null },
      data: { readAt: new Date() },
    });
    return result.count;
  }

  async markAllRead(userId: string): Promise<number> {
    const result = await this.db.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    return result.count;
  }
}
