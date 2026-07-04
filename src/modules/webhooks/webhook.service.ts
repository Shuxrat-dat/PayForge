import {
  type Prisma,
  type WebhookDelivery,
  type WebhookDeliveryStatus,
  type WebhookEndpoint,
  type WebhookEvent,
} from '@prisma/client';

import { logger } from '@/config/logger';
import { QUEUES, type MessageBus } from '@/queues/contracts';
import { randomToken } from '@/shared/crypto';
import { generateId, ID_PREFIX } from '@/shared/ids';
import { NotFoundError } from '@/shared/errors';
import { type Paginated, paginated, type PageParams } from '@/shared/pagination';

import { type WebhookEventType } from './webhook-events';
import { type DeliveryWithRelations, type WebhookRepository } from './webhook.repository';
import { signPayload } from './webhook-signature';

const DELIVERY_TIMEOUT_MS = 10_000;
const MAX_ATTEMPTS = 5;
const RESPONSE_BODY_LIMIT = 1000;
// Escalating backoff: 1m, 5m, 30m, 2h. The fifth failure is terminal.
const RETRY_SCHEDULE_SECONDS = [60, 300, 1800, 7200];

export interface CreateEndpointInput {
  url: string;
  description?: string;
  enabledEvents: string[];
}

export interface UpdateEndpointInput {
  url?: string;
  description?: string | null;
  enabledEvents?: string[];
  status?: 'ENABLED' | 'DISABLED';
}

export class WebhookService {
  constructor(
    private readonly repository: WebhookRepository,
    private readonly bus: MessageBus,
  ) {}

  async emit(
    merchantId: string,
    type: WebhookEventType,
    object: Record<string, unknown>,
  ): Promise<void> {
    const publicId = generateId(ID_PREFIX.webhookEvent);
    const event = await this.repository.createEvent({
      publicId,
      merchantId,
      type,
      payload: {
        id: publicId,
        type,
        created: Math.floor(Date.now() / 1000),
        data: { object },
      } as unknown as Prisma.InputJsonValue,
    });

    const endpoints = await this.repository.listEnabledEndpointsForEvent(merchantId, type);
    if (endpoints.length === 0) {
      return;
    }
    const deliveryIds = await this.repository.createDeliveries(
      endpoints.map((endpoint) => ({ eventId: event.id, endpointId: endpoint.id })),
    );
    await Promise.all(
      deliveryIds.map((deliveryId) => this.bus.publish(QUEUES.webhookDelivery, { deliveryId })),
    );
  }

  async attemptDelivery(deliveryId: string): Promise<void> {
    const delivery = await this.repository.findDeliveryById(deliveryId);
    if (!delivery || delivery.status === 'SUCCEEDED' || delivery.status === 'FAILED') {
      return;
    }

    const attempt = delivery.attemptCount + 1;
    const body = JSON.stringify(delivery.event.payload);
    const timestamp = Math.floor(Date.now() / 1000);

    let responseStatusCode: number | null = null;
    let responseBody: string | null = null;
    let succeeded = false;

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), DELIVERY_TIMEOUT_MS);
      try {
        const response = await fetch(delivery.endpoint.url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'payforge-signature': signPayload(delivery.endpoint.secret, body, timestamp),
            'payforge-event-id': (delivery.event.payload as { id?: string }).id ?? delivery.eventId,
          },
          body,
          signal: controller.signal,
        });
        responseStatusCode = response.status;
        responseBody = (await response.text()).slice(0, RESPONSE_BODY_LIMIT);
        succeeded = response.ok;
      } finally {
        clearTimeout(timeout);
      }
    } catch (error) {
      responseBody = error instanceof Error ? error.message : String(error);
    }

    if (succeeded) {
      await this.repository.updateDelivery(delivery.id, {
        status: 'SUCCEEDED',
        attemptCount: attempt,
        responseStatusCode,
        responseBody,
        lastAttemptAt: new Date(),
        nextAttemptAt: null,
      });
      return;
    }

    const exhausted = attempt >= MAX_ATTEMPTS;
    const nextAttemptAt = exhausted
      ? null
      : new Date(Date.now() + (RETRY_SCHEDULE_SECONDS[attempt - 1] ?? 7200) * 1000);

    await this.repository.updateDelivery(delivery.id, {
      status: exhausted ? 'FAILED' : 'RETRYING',
      attemptCount: attempt,
      responseStatusCode,
      responseBody,
      lastAttemptAt: new Date(),
      nextAttemptAt,
    });

    logger.warn('webhook delivery attempt failed', {
      deliveryId: delivery.id,
      endpointUrl: delivery.endpoint.url,
      attempt,
      responseStatusCode,
      exhausted,
    });
  }

  async dispatchDueDeliveries(limit = 100): Promise<number> {
    const dueIds = await this.repository.findDueDeliveryIds(limit);
    for (const deliveryId of dueIds) {
      await this.repository.updateDelivery(deliveryId, { status: 'PENDING', nextAttemptAt: null });
      await this.bus.publish(QUEUES.webhookDelivery, { deliveryId });
    }
    return dueIds.length;
  }

  async createEndpoint(
    merchantId: string,
    input: CreateEndpointInput,
  ): Promise<EndpointView & { secret: string }> {
    const secret = `whsec_${randomToken(24)}`;
    const endpoint = await this.repository.createEndpoint({
      publicId: generateId(ID_PREFIX.webhookEndpoint),
      merchantId,
      url: input.url,
      description: input.description,
      enabledEvents: input.enabledEvents,
      secret,
    });
    return { ...serializeEndpoint(endpoint), secret };
  }

  async listEndpoints(merchantId: string): Promise<EndpointView[]> {
    const endpoints = await this.repository.listEndpoints(merchantId);
    return endpoints.map(serializeEndpoint);
  }

  async getEndpoint(publicId: string, merchantId: string): Promise<EndpointView> {
    const endpoint = await this.requireEndpoint(publicId, merchantId);
    return serializeEndpoint(endpoint);
  }

  async updateEndpoint(
    publicId: string,
    merchantId: string,
    input: UpdateEndpointInput,
  ): Promise<EndpointView> {
    const endpoint = await this.requireEndpoint(publicId, merchantId);
    const updated = await this.repository.updateEndpoint(endpoint.id, input);
    return serializeEndpoint(updated);
  }

  async deleteEndpoint(publicId: string, merchantId: string): Promise<void> {
    const endpoint = await this.requireEndpoint(publicId, merchantId);
    await this.repository.deleteEndpoint(endpoint.id);
  }

  async listEvents(
    merchantId: string,
    type: string | undefined,
    page: PageParams,
  ): Promise<Paginated<EventView>> {
    const { rows, total } = await this.repository.listEvents(merchantId, type, page);
    return paginated(rows.map(serializeEvent), total, page);
  }

  async listDeliveries(
    merchantId: string,
    filters: { endpointId?: string; status?: WebhookDeliveryStatus },
    page: PageParams,
  ): Promise<Paginated<DeliveryView>> {
    const { rows, total } = await this.repository.listDeliveries(merchantId, filters, page);
    return paginated(rows.map(serializeDelivery), total, page);
  }

  async retryDelivery(id: string, merchantId: string): Promise<void> {
    const delivery = await this.repository.findDeliveryForMerchant(id, merchantId);
    if (!delivery) {
      throw new NotFoundError('webhook delivery', id);
    }
    await this.repository.updateDelivery(delivery.id, {
      status: 'PENDING',
      attemptCount: Math.min(delivery.attemptCount, MAX_ATTEMPTS - 1),
      nextAttemptAt: null,
    });
    await this.bus.publish(QUEUES.webhookDelivery, { deliveryId: delivery.id });
  }

  private async requireEndpoint(publicId: string, merchantId: string): Promise<WebhookEndpoint> {
    const endpoint = await this.repository.findEndpointById(publicId, merchantId);
    if (!endpoint) {
      throw new NotFoundError('webhook endpoint', publicId);
    }
    return endpoint;
  }
}

export interface EndpointView {
  id: string;
  url: string;
  description: string | null;
  enabledEvents: string[];
  status: string;
  createdAt: string;
}

export interface EventView {
  id: string;
  type: string;
  payload: unknown;
  createdAt: string;
}

export interface DeliveryView {
  id: string;
  eventId: string;
  eventType: string;
  endpointId: string;
  endpointUrl: string;
  status: string;
  attemptCount: number;
  responseStatusCode: number | null;
  lastAttemptAt: string | null;
  nextAttemptAt: string | null;
  createdAt: string;
}

function serializeEndpoint(endpoint: WebhookEndpoint): EndpointView {
  return {
    id: endpoint.publicId,
    url: endpoint.url,
    description: endpoint.description,
    enabledEvents: endpoint.enabledEvents,
    status: endpoint.status,
    createdAt: endpoint.createdAt.toISOString(),
  };
}

function serializeEvent(event: WebhookEvent): EventView {
  return {
    id: event.publicId,
    type: event.type,
    payload: event.payload,
    createdAt: event.createdAt.toISOString(),
  };
}

function serializeDelivery(delivery: DeliveryWithRelations): DeliveryView {
  return {
    id: delivery.id,
    eventId: delivery.event.publicId,
    eventType: delivery.event.type,
    endpointId: delivery.endpoint.publicId,
    endpointUrl: delivery.endpoint.url,
    status: delivery.status,
    attemptCount: delivery.attemptCount,
    responseStatusCode: delivery.responseStatusCode,
    lastAttemptAt: delivery.lastAttemptAt?.toISOString() ?? null,
    nextAttemptAt: delivery.nextAttemptAt?.toISOString() ?? null,
    createdAt: delivery.createdAt.toISOString(),
  };
}

export type { WebhookDelivery };
