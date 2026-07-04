import {
  type Prisma,
  type PrismaClient,
  type WebhookDelivery,
  type WebhookDeliveryStatus,
  type WebhookEndpoint,
  type WebhookEvent,
} from '@prisma/client';

import { type PageParams, toSkipTake } from '@/shared/pagination';

export type DeliveryWithRelations = WebhookDelivery & {
  event: WebhookEvent;
  endpoint: WebhookEndpoint;
};

export class WebhookRepository {
  constructor(private readonly db: PrismaClient) {}

  async createEndpoint(data: Prisma.WebhookEndpointUncheckedCreateInput): Promise<WebhookEndpoint> {
    return this.db.webhookEndpoint.create({ data });
  }

  async findEndpointById(id: string, merchantId: string): Promise<WebhookEndpoint | null> {
    return this.db.webhookEndpoint.findFirst({ where: { publicId: id, merchantId } });
  }

  async listEndpoints(merchantId: string): Promise<WebhookEndpoint[]> {
    return this.db.webhookEndpoint.findMany({
      where: { merchantId },
      orderBy: { createdAt: 'asc' },
    });
  }

  async updateEndpoint(
    id: string,
    data: Prisma.WebhookEndpointUncheckedUpdateInput,
  ): Promise<WebhookEndpoint> {
    return this.db.webhookEndpoint.update({ where: { id }, data });
  }

  async deleteEndpoint(id: string): Promise<void> {
    await this.db.webhookDelivery.deleteMany({ where: { endpointId: id } });
    await this.db.webhookEndpoint.delete({ where: { id } });
  }

  async listEnabledEndpointsForEvent(
    merchantId: string,
    eventType: string,
  ): Promise<WebhookEndpoint[]> {
    return this.db.webhookEndpoint.findMany({
      where: {
        merchantId,
        status: 'ENABLED',
        OR: [{ enabledEvents: { has: eventType } }, { enabledEvents: { has: '*' } }],
      },
    });
  }

  async createEvent(data: Prisma.WebhookEventUncheckedCreateInput): Promise<WebhookEvent> {
    return this.db.webhookEvent.create({ data });
  }

  async listEvents(
    merchantId: string,
    type: string | undefined,
    page: PageParams,
  ): Promise<{ rows: WebhookEvent[]; total: number }> {
    const where: Prisma.WebhookEventWhereInput = { merchantId, type };
    const [rows, total] = await this.db.$transaction([
      this.db.webhookEvent.findMany({ where, orderBy: { createdAt: 'desc' }, ...toSkipTake(page) }),
      this.db.webhookEvent.count({ where }),
    ]);
    return { rows, total };
  }

  async createDeliveries(
    deliveries: Prisma.WebhookDeliveryUncheckedCreateInput[],
  ): Promise<string[]> {
    const created = await this.db.$transaction(
      deliveries.map((delivery) => this.db.webhookDelivery.create({ data: delivery })),
    );
    return created.map((delivery) => delivery.id);
  }

  async findDeliveryById(id: string): Promise<DeliveryWithRelations | null> {
    return this.db.webhookDelivery.findUnique({
      where: { id },
      include: { event: true, endpoint: true },
    });
  }

  async findDeliveryForMerchant(id: string, merchantId: string): Promise<WebhookDelivery | null> {
    return this.db.webhookDelivery.findFirst({
      where: { id, endpoint: { merchantId } },
    });
  }

  async listDeliveries(
    merchantId: string,
    filters: { endpointId?: string; status?: WebhookDeliveryStatus },
    page: PageParams,
  ): Promise<{ rows: DeliveryWithRelations[]; total: number }> {
    const where: Prisma.WebhookDeliveryWhereInput = {
      endpoint: { merchantId, ...(filters.endpointId ? { publicId: filters.endpointId } : {}) },
      status: filters.status,
    };
    const [rows, total] = await this.db.$transaction([
      this.db.webhookDelivery.findMany({
        where,
        include: { event: true, endpoint: true },
        orderBy: { createdAt: 'desc' },
        ...toSkipTake(page),
      }),
      this.db.webhookDelivery.count({ where }),
    ]);
    return { rows, total };
  }

  async updateDelivery(
    id: string,
    data: Prisma.WebhookDeliveryUncheckedUpdateInput,
  ): Promise<WebhookDelivery> {
    return this.db.webhookDelivery.update({ where: { id }, data });
  }

  async findDueDeliveryIds(limit: number): Promise<string[]> {
    const rows = await this.db.webhookDelivery.findMany({
      where: { status: 'RETRYING', nextAttemptAt: { lte: new Date() } },
      select: { id: true },
      orderBy: { nextAttemptAt: 'asc' },
      take: limit,
    });
    return rows.map((row) => row.id);
  }
}
