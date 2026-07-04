import { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { RateLimiterRedis, RateLimiterRes } from 'rate-limiter-flexible';

import { redis } from '@/infra/redis';
import { TooManyRequestsError } from '@/shared/errors';

function createLimiter(
  keyPrefix: string,
  points: number,
  durationSeconds: number,
  blockSeconds = 0,
) {
  return new RateLimiterRedis({
    storeClient: redis,
    keyPrefix,
    points,
    duration: durationSeconds,
    blockDuration: blockSeconds,
  });
}

// Login gets a dedicated, stricter bucket keyed by IP + email to slow down
// credential stuffing without locking out a whole office NAT.
export const loginLimiter = createLimiter('rl:login', 10, 900, 900);
export const authLimiter = createLimiter('rl:auth', 30, 900);
export const apiLimiter = createLimiter('rl:api', 120, 60);
export const publicLimiter = createLimiter('rl:public', 60, 60);

type KeyResolver = (req: Request) => string;

const byIp: KeyResolver = (req) => req.ip ?? 'unknown';

export const byApiKeyOrIp: KeyResolver = (req) => req.apiKey?.merchantId ?? req.ip ?? 'unknown';

export const byIpAndEmail: KeyResolver = (req) => {
  const email =
    typeof (req.body as { email?: unknown })?.email === 'string'
      ? (req.body as { email: string }).email.toLowerCase()
      : '';
  return `${req.ip ?? 'unknown'}:${email}`;
};

export function rateLimit(
  limiter: RateLimiterRedis,
  keyResolver: KeyResolver = byIp,
): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      await limiter.consume(keyResolver(req));
      next();
    } catch (rejection) {
      if (rejection instanceof RateLimiterRes) {
        next(new TooManyRequestsError(Math.max(1, Math.ceil(rejection.msBeforeNext / 1000))));
        return;
      }
      next(rejection);
    }
  };
}
