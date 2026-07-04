import amqp, { type Channel, type ConfirmChannel, type ConsumeMessage } from 'amqplib';

import { env } from '@/config/env';
import { logger } from '@/config/logger';
import { QUEUES, type QueueName } from '@/queues/contracts';

type AmqpConnection = Awaited<ReturnType<typeof amqp.connect>>;

const EXCHANGE = 'payforge';
const DEAD_LETTER_EXCHANGE = 'payforge.dlx';
const RETRY_DELAY_MS = 15_000;
const RECONNECT_DELAY_MS = 5_000;

export interface ConsumeOptions {
  prefetch?: number;
  maxAttempts?: number;
}

interface ConsumerRegistration {
  queue: QueueName;
  handler: (payload: unknown, message: ConsumeMessage) => Promise<void>;
  options: ConsumeOptions;
}

export class RabbitMqClient {
  private connection: AmqpConnection | null = null;
  private publishChannel: ConfirmChannel | null = null;
  private consumerChannels: Channel[] = [];
  private consumers: ConsumerRegistration[] = [];
  private closing = false;

  constructor(private readonly url: string) {}

  get isConnected(): boolean {
    return this.publishChannel !== null;
  }

  async connect(): Promise<void> {
    this.connection = await amqp.connect(this.url);
    this.connection.on('error', (error: Error) => {
      logger.error('rabbitmq connection error', { error: error.message });
    });
    this.connection.on('close', () => {
      if (this.closing) {
        return;
      }
      logger.warn('rabbitmq connection lost, reconnecting');
      this.publishChannel = null;
      this.consumerChannels = [];
      setTimeout(() => {
        this.reconnect().catch((error: Error) => {
          logger.error('rabbitmq reconnect failed', { error: error.message });
        });
      }, RECONNECT_DELAY_MS);
    });

    this.publishChannel = await this.connection.createConfirmChannel();
    await this.assertTopology(this.publishChannel);
    logger.info('connected to rabbitmq');
  }

  private async reconnect(): Promise<void> {
    try {
      await this.connect();
      const registrations = this.consumers;
      this.consumers = [];
      for (const registration of registrations) {
        await this.consume(registration.queue, registration.handler, registration.options);
      }
    } catch (error) {
      setTimeout(() => {
        this.reconnect().catch(() => undefined);
      }, RECONNECT_DELAY_MS);
      throw error;
    }
  }

  private async assertTopology(channel: Channel): Promise<void> {
    await channel.assertExchange(EXCHANGE, 'direct', { durable: true });
    await channel.assertExchange(DEAD_LETTER_EXCHANGE, 'direct', { durable: true });

    for (const queue of Object.values(QUEUES)) {
      await channel.assertQueue(queue, {
        durable: true,
        deadLetterExchange: DEAD_LETTER_EXCHANGE,
        deadLetterRoutingKey: `${queue}.dead`,
      });
      await channel.bindQueue(queue, EXCHANGE, queue);

      await channel.assertQueue(`${queue}.retry`, {
        durable: true,
        messageTtl: RETRY_DELAY_MS,
        deadLetterExchange: EXCHANGE,
        deadLetterRoutingKey: queue,
      });
      await channel.bindQueue(`${queue}.retry`, EXCHANGE, `${queue}.retry`);

      await channel.assertQueue(`${queue}.dead`, { durable: true });
      await channel.bindQueue(`${queue}.dead`, DEAD_LETTER_EXCHANGE, `${queue}.dead`);
    }
  }

  async publish(queue: QueueName, payload: unknown): Promise<void> {
    const channel = this.publishChannel;
    if (!channel) {
      throw new Error('RabbitMQ publish channel is not available');
    }
    const content = Buffer.from(JSON.stringify(payload));
    await new Promise<void>((resolve, reject) => {
      channel.publish(
        EXCHANGE,
        queue,
        content,
        { persistent: true, contentType: 'application/json' },
        (error) => (error ? reject(error) : resolve()),
      );
    });
  }

  async consume(
    queue: QueueName,
    handler: (payload: unknown, message: ConsumeMessage) => Promise<void>,
    options: ConsumeOptions = {},
  ): Promise<void> {
    if (!this.connection) {
      throw new Error('RabbitMQ connection is not available');
    }
    const { prefetch = 10, maxAttempts = 5 } = options;
    const channel = await this.connection.createChannel();
    await channel.prefetch(prefetch);
    this.consumerChannels.push(channel);
    this.consumers.push({ queue, handler, options });

    await channel.consume(queue, (message) => {
      if (!message) {
        return;
      }
      void this.handleMessage(channel, queue, message, handler, maxAttempts);
    });
    logger.info('consumer started', { queue, prefetch });
  }

  private async handleMessage(
    channel: Channel,
    queue: QueueName,
    message: ConsumeMessage,
    handler: (payload: unknown, message: ConsumeMessage) => Promise<void>,
    maxAttempts: number,
  ): Promise<void> {
    const attempt = Number(message.properties.headers?.['x-attempt'] ?? 1);
    try {
      const payload: unknown = JSON.parse(message.content.toString());
      await handler(payload, message);
      channel.ack(message);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (attempt >= maxAttempts) {
        logger.error('message moved to dead letter queue', { queue, attempt, reason });
        channel.nack(message, false, false);
        return;
      }
      logger.warn('message scheduled for retry', { queue, attempt, reason });
      channel.publish(EXCHANGE, `${queue}.retry`, message.content, {
        persistent: true,
        contentType: 'application/json',
        headers: { 'x-attempt': attempt + 1 },
      });
      channel.ack(message);
    }
  }

  async close(): Promise<void> {
    this.closing = true;
    for (const channel of this.consumerChannels) {
      await channel.close().catch(() => undefined);
    }
    if (this.publishChannel) {
      await this.publishChannel.close().catch(() => undefined);
    }
    if (this.connection) {
      await this.connection.close().catch(() => undefined);
    }
  }
}

export const rabbit = new RabbitMqClient(env.RABBITMQ_URL);
