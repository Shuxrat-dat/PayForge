import { Redis } from 'ioredis';

import { env } from '@/config/env';
import { logger } from '@/config/logger';

export const redis = new Redis(env.REDIS_URL, {
  lazyConnect: true,
  maxRetriesPerRequest: 3,
  retryStrategy: (attempt) => Math.min(attempt * 200, 5000),
});

redis.on('error', (error) => {
  logger.error('redis error', { error: error.message });
});

export async function connectRedis(): Promise<void> {
  if (redis.status === 'wait') {
    await redis.connect();
  }
  logger.info('connected to redis');
}

export async function disconnectRedis(): Promise<void> {
  await redis.quit();
}
