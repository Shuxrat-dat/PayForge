import { rabbit } from '@/infra/rabbitmq';

import { type MessageBus, type QueueName, type QueuePayloads } from './contracts';

export class RabbitMessageBus implements MessageBus {
  async publish<Q extends QueueName>(queue: Q, payload: QueuePayloads[Q]): Promise<void> {
    await rabbit.publish(queue, payload);
  }
}

export const messageBus: MessageBus = new RabbitMessageBus();
