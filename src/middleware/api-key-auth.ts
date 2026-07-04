import { type NextFunction, type Request, type RequestHandler, type Response } from 'express';

import { prisma } from '@/infra/prisma';
import { sha256 } from '@/shared/crypto';
import { ForbiddenError, UnauthorizedError } from '@/shared/errors';

const LAST_USED_WRITE_INTERVAL_MS = 60_000;

interface ApiKeyAuthOptions {
  allowPublishable?: boolean;
}

export function apiKeyAuth(options: ApiKeyAuthOptions = {}): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const header = req.header('authorization');
      if (!header?.startsWith('Bearer ')) {
        throw new UnauthorizedError('Provide your API key as a Bearer token', 'api_key_required');
      }
      const rawKey = header.slice('Bearer '.length).trim();
      if (!rawKey.startsWith('sk_') && !rawKey.startsWith('pk_')) {
        throw new UnauthorizedError('Invalid API key', 'invalid_api_key');
      }

      const apiKey = await prisma.apiKey.findUnique({
        where: { keyHash: sha256(rawKey) },
        include: { merchant: { select: { status: true } } },
      });

      if (
        !apiKey ||
        apiKey.revokedAt !== null ||
        (apiKey.expiresAt !== null && apiKey.expiresAt < new Date())
      ) {
        throw new UnauthorizedError('Invalid API key', 'invalid_api_key');
      }
      if (apiKey.type === 'PUBLISHABLE' && !options.allowPublishable) {
        throw new ForbiddenError('This endpoint requires a secret API key', 'secret_key_required');
      }
      if (apiKey.merchant.status !== 'ACTIVE') {
        throw new ForbiddenError('Merchant account is not active', 'merchant_inactive');
      }

      req.apiKey = { keyId: apiKey.id, merchantId: apiKey.merchantId, type: apiKey.type };

      const lastUsed = apiKey.lastUsedAt?.getTime() ?? 0;
      if (Date.now() - lastUsed > LAST_USED_WRITE_INTERVAL_MS) {
        prisma.apiKey
          .update({ where: { id: apiKey.id }, data: { lastUsedAt: new Date() } })
          .catch(() => undefined);
      }

      next();
    } catch (error) {
      next(error);
    }
  };
}
