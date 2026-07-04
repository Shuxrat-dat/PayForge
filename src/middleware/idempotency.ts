import { Prisma, type IdempotencyKey } from '@prisma/client';
import { type NextFunction, type Request, type RequestHandler, type Response } from 'express';

import { logger } from '@/config/logger';
import { prisma } from '@/infra/prisma';
import { sha256 } from '@/shared/crypto';
import { BadRequestError, ConflictError, UnprocessableError } from '@/shared/errors';

const KEY_TTL_MS = 24 * 60 * 60 * 1000;

function hashRequest(req: Request): string {
  return sha256(`${req.method} ${req.originalUrl} ${JSON.stringify(req.body ?? {})}`);
}

async function persistResult(id: string, status: number, body: unknown): Promise<void> {
  try {
    if (status >= 500) {
      // Server-side failures should not poison the key; the client may retry.
      await prisma.idempotencyKey.delete({ where: { id } });
      return;
    }
    await prisma.idempotencyKey.update({
      where: { id },
      data: {
        status: 'COMPLETED',
        responseStatus: status,
        responseBody: (body ?? Prisma.JsonNull) as Prisma.InputJsonValue,
      },
    });
  } catch (error) {
    logger.error('failed to persist idempotency result', {
      idempotencyKeyId: id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export function idempotency(): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const key = req.header('idempotency-key');
      if (!key || !req.apiKey) {
        next();
        return;
      }
      if (key.length > 255) {
        throw new BadRequestError('Idempotency key must be 255 characters or fewer');
      }

      const merchantId = req.apiKey.merchantId;
      const requestHash = hashRequest(req);

      const existing = await prisma.idempotencyKey.findUnique({
        where: { merchantId_key: { merchantId, key } },
      });

      if (existing && existing.expiresAt > new Date()) {
        if (existing.requestHash !== requestHash) {
          throw new UnprocessableError(
            'This idempotency key was already used with a different request payload',
            'idempotency_key_reused',
          );
        }
        if (existing.status === 'PROCESSING') {
          throw new ConflictError(
            'A request with this idempotency key is still being processed',
            'idempotency_key_in_flight',
          );
        }
        res.setHeader('Idempotent-Replayed', 'true');
        res.status(existing.responseStatus ?? 200).json(existing.responseBody);
        return;
      }

      if (existing) {
        await prisma.idempotencyKey.delete({ where: { id: existing.id } });
      }

      let record: IdempotencyKey;
      try {
        record = await prisma.idempotencyKey.create({
          data: {
            merchantId,
            key,
            requestMethod: req.method,
            requestPath: req.originalUrl,
            requestHash,
            expiresAt: new Date(Date.now() + KEY_TTL_MS),
          },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictError(
            'A request with this idempotency key is still being processed',
            'idempotency_key_in_flight',
          );
        }
        throw error;
      }

      const originalJson = res.json.bind(res);
      res.json = ((body: unknown) => {
        void persistResult(record.id, res.statusCode, body);
        return originalJson(body);
      }) as Response['json'];

      next();
    } catch (error) {
      next(error);
    }
  };
}
