import { logger } from '@/config/logger';
import { type Container } from '@/container';
import { prisma } from '@/infra/prisma';
import { redis } from '@/infra/redis';

interface ScheduledJob {
  name: string;
  intervalMs: number;
  lockTtlSeconds: number;
  run: () => Promise<number | void>;
}

// Interval jobs guarded by a Redis lock so that scaling workers horizontally
// never runs the same sweep twice.
async function runWithLock(job: ScheduledJob): Promise<void> {
  const lockKey = `lock:job:${job.name}`;
  const acquired = await redis.set(lockKey, process.pid.toString(), 'EX', job.lockTtlSeconds, 'NX');
  if (!acquired) {
    return;
  }
  try {
    const result = await job.run();
    if (typeof result === 'number' && result > 0) {
      logger.info('scheduled job processed items', { job: job.name, count: result });
    }
  } catch (error) {
    logger.error('scheduled job failed', {
      job: job.name,
      error: error instanceof Error ? error.message : String(error),
    });
  } finally {
    await redis.del(lockKey).catch(() => undefined);
  }
}

export function startScheduler(container: Container): () => void {
  const jobs: ScheduledJob[] = [
    {
      name: 'subscriptions.renew',
      intervalMs: 60_000,
      lockTtlSeconds: 55,
      run: () => container.subscriptionService.renewDue(),
    },
    {
      name: 'invoices.dunning',
      intervalMs: 60_000,
      lockTtlSeconds: 55,
      run: () => container.invoiceService.runDunning(),
    },
    {
      name: 'checkout.expire',
      intervalMs: 60_000,
      lockTtlSeconds: 55,
      run: () => container.checkoutService.expireDue(),
    },
    {
      name: 'webhooks.dispatch-due',
      intervalMs: 30_000,
      lockTtlSeconds: 25,
      run: () => container.webhookService.dispatchDueDeliveries(),
    },
    {
      name: 'disputes.close-overdue',
      intervalMs: 60 * 60_000,
      lockTtlSeconds: 300,
      run: () => container.disputeService.closeOverdue(),
    },
    {
      name: 'idempotency.cleanup',
      intervalMs: 60 * 60_000,
      lockTtlSeconds: 300,
      run: async () => {
        const result = await prisma.idempotencyKey.deleteMany({
          where: { expiresAt: { lt: new Date() } },
        });
        return result.count;
      },
    },
    {
      name: 'sessions.cleanup',
      intervalMs: 60 * 60_000,
      lockTtlSeconds: 300,
      run: async () => {
        const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
        const result = await prisma.session.deleteMany({
          where: { expiresAt: { lt: cutoff } },
        });
        return result.count;
      },
    },
  ];

  const timers = jobs.map((job) =>
    setInterval(() => {
      void runWithLock(job);
    }, job.intervalMs),
  );
  logger.info('scheduler started', { jobs: jobs.map((job) => job.name) });

  return () => {
    for (const timer of timers) {
      clearInterval(timer);
    }
  };
}
