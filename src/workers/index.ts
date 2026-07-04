import { logger } from '@/config/logger';
import { buildContainer } from '@/container';
import { connectPrisma, disconnectPrisma } from '@/infra/prisma';
import { rabbit } from '@/infra/rabbitmq';
import { connectRedis, disconnectRedis } from '@/infra/redis';

import { startConsumers } from './consumers';
import { startScheduler } from './scheduler';

async function main(): Promise<void> {
  await connectPrisma();
  await connectRedis();
  await rabbit.connect();

  const container = buildContainer();
  await startConsumers(container);
  const stopScheduler = startScheduler(container);

  logger.info('worker is running');

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info('worker shutting down', { signal });
    stopScheduler();
    void (async () => {
      await rabbit.close();
      await disconnectPrisma();
      await disconnectRedis();
      process.exit(0);
    })();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error: Error) => {
  logger.error('worker failed to start', { error: error.message, stack: error.stack });
  process.exit(1);
});
