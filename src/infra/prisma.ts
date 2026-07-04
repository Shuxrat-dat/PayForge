import { PrismaClient } from '@prisma/client';

import { env } from '@/config/env';
import { logger } from '@/config/logger';

export const prisma = new PrismaClient({
  log: env.isDevelopment ? ['warn', 'error'] : ['error'],
});

export async function connectPrisma(): Promise<void> {
  await prisma.$connect();
  logger.info('connected to postgres');
}

export async function disconnectPrisma(): Promise<void> {
  await prisma.$disconnect();
}
