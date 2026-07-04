import { createApp } from './app';
import { env } from './config/env';
import { logger } from './config/logger';
import { buildContainer } from './container';
import { connectPrisma, disconnectPrisma } from './infra/prisma';
import { rabbit } from './infra/rabbitmq';
import { connectRedis, disconnectRedis } from './infra/redis';

async function main(): Promise<void> {
  await connectPrisma();
  await connectRedis();
  await rabbit.connect();

  const container = buildContainer();
  const app = createApp(container);

  const server = app.listen(env.PORT, () => {
    logger.info(`api listening on :${env.PORT}`, { docs: `${env.API_BASE_URL}/docs` });
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info('api shutting down', { signal });
    server.close(() => {
      void (async () => {
        await rabbit.close();
        await disconnectPrisma();
        await disconnectRedis();
        process.exit(0);
      })();
    });
    // Do not wait forever for keep-alive connections.
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error: Error) => {
  logger.error('api failed to start', { error: error.message, stack: error.stack });
  process.exit(1);
});
