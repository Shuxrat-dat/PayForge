import { type NextFunction, type Request, type RequestHandler, type Response } from 'express';

import { ForbiddenError, UnauthorizedError } from '@/shared/errors';

export function requirePermission(...required: string[]): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      next(new UnauthorizedError());
      return;
    }
    const granted = new Set(req.user.permissions);
    const missing = required.filter((permission) => !granted.has(permission));
    if (missing.length > 0) {
      next(new ForbiddenError(`Missing required permission: ${missing.join(', ')}`));
      return;
    }
    next();
  };
}

export function requireRole(role: string): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      next(new UnauthorizedError());
      return;
    }
    if (!req.user.roles.includes(role)) {
      next(new ForbiddenError());
      return;
    }
    next();
  };
}
