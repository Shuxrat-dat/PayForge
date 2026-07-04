import { type NextFunction, type Request, type RequestHandler, type Response } from 'express';

import { prisma } from '@/infra/prisma';
import { ForbiddenError, UnauthorizedError } from '@/shared/errors';

import { apiKeyAuth } from './api-key-auth';
import { authenticate } from './authenticate';

interface MerchantAuthOptions {
  allowPublishable?: boolean;
}

// Merchant-scoped endpoints accept either an API key (server-to-server) or a
// dashboard JWT belonging to the merchant owner. Both paths end with
// req.merchantId resolved.
export function merchantAuth(options: MerchantAuthOptions = {}): RequestHandler {
  const viaApiKey = apiKeyAuth(options);
  const viaJwt = authenticate();

  return (req: Request, res: Response, next: NextFunction) => {
    const header = req.header('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';

    if (!token) {
      next(new UnauthorizedError());
      return;
    }

    if (token.startsWith('sk_') || token.startsWith('pk_')) {
      void viaApiKey(req, res, (error?: unknown) => {
        if (error) {
          next(error);
          return;
        }
        req.merchantId = req.apiKey?.merchantId;
        next();
      });
      return;
    }

    void viaJwt(req, res, (error?: unknown) => {
      if (error) {
        next(error);
        return;
      }
      resolveMerchantForUser(req)
        .then(next)
        .catch((resolveError: unknown) => next(resolveError));
    });
  };
}

// Dashboard-only variant: rejects API keys so sensitive resources
// (API key management itself) stay behind an interactive login.
export function dashboardMerchantAuth(): RequestHandler {
  const viaJwt = authenticate();
  return (req: Request, res: Response, next: NextFunction) => {
    void viaJwt(req, res, (error?: unknown) => {
      if (error) {
        next(error);
        return;
      }
      resolveMerchantForUser(req)
        .then(next)
        .catch((resolveError: unknown) => next(resolveError));
    });
  };
}

async function resolveMerchantForUser(req: Request): Promise<void> {
  const merchant = await prisma.merchant.findUnique({
    where: { ownerId: req.user!.id },
    select: { id: true },
  });
  if (!merchant) {
    throw new ForbiddenError(
      'No merchant account is associated with this user',
      'merchant_required',
    );
  }
  req.merchantId = merchant.id;
}
