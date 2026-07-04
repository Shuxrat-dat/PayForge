import { Router } from 'express';

import { prisma } from '@/infra/prisma';
import { rabbit } from '@/infra/rabbitmq';
import { redis } from '@/infra/redis';
import { asyncHandler } from '@/shared/async-handler';

type ComponentStatus = 'up' | 'down';

async function checkPostgres(): Promise<ComponentStatus> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return 'up';
  } catch {
    return 'down';
  }
}

async function checkRedis(): Promise<ComponentStatus> {
  try {
    return (await redis.ping()) === 'PONG' ? 'up' : 'down';
  } catch {
    return 'down';
  }
}

export function healthRoutes(): Router {
  const router = Router();
  const startedAt = Date.now();

  router.get('/live', (_req, res) => {
    res.json({ status: 'ok', uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000) });
  });

  router.get(
    '/ready',
    asyncHandler(async (_req, res) => {
      const [postgres, redisStatus] = await Promise.all([checkPostgres(), checkRedis()]);
      const components = {
        postgres,
        redis: redisStatus,
        rabbitmq: rabbit.isConnected ? ('up' as const) : ('down' as const),
      };
      const healthy = Object.values(components).every((status) => status === 'up');
      res.status(healthy ? 200 : 503).json({
        status: healthy ? 'ok' : 'degraded',
        components,
      });
    }),
  );

  return router;
}
