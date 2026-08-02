import { createApp } from './app';
import { env } from './config/env';
import { logger } from './config/logger';
import { buildContainer } from './container';
import { connectPrisma, disconnectPrisma } from './infra/prisma';
import { rabbit } from './infra/rabbitmq';
import { connectRedis, disconnectRedis } from './infra/redis';

const SHUTDOWN_TIMEOUT_MS = 10_000;

async function main(): Promise<void> {
  await connectPrisma();
  await connectRedis();
  await rabbit.connect();

  const app = createApp(buildContainer());
  const server = app.listen(env.PORT, () => {
    logger.info(`API listening on :${env.PORT}`, { docs: `${env.API_BASE_URL}/docs` });
  });

  let shuttingDown = false;

  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('API shutting down', { signal });

    server.close(() => {
      void (async () => {
        await rabbit.close();
        await disconnectPrisma();
        await disconnectRedis();
        process.exit(0);
      })();
    });

    // Force exit if keep-alive connections hang
    setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error: Error) => {
  logger.error('API failed to start', { error: error.message, stack: error.stack });
  process.exit(1);
});
