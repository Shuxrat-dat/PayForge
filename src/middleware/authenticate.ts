import { type NextFunction, type Request, type RequestHandler, type Response } from 'express';

import { redis } from '@/infra/redis';
import { UnauthorizedError } from '@/shared/errors';
import { verifyAccessToken } from '@/shared/jwt';

export function revokedSessionKey(sessionId: string): string {
  return `auth:revoked-session:${sessionId}`;
}

export function authenticate(): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const header = req.header('authorization');
      if (!header?.startsWith('Bearer ')) {
        throw new UnauthorizedError();
      }
      const payload = verifyAccessToken(header.slice('Bearer '.length));

      const revoked = await redis.exists(revokedSessionKey(payload.sid));
      if (revoked) {
        throw new UnauthorizedError('Session has been revoked', 'session_revoked');
      }

      req.user = {
        id: payload.sub,
        email: payload.email,
        sessionId: payload.sid,
        roles: payload.roles,
        permissions: payload.permissions,
      };
      next();
    } catch (error) {
      next(error);
    }
  };
}
