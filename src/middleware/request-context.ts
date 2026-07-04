import { randomUUID } from 'node:crypto';

import { type NextFunction, type Request, type RequestHandler, type Response } from 'express';

import { logger } from '@/config/logger';

export function requestContext(): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const incoming = req.header('x-request-id');
    req.id = incoming && incoming.length <= 64 ? incoming : randomUUID();
    req.log = logger.child({ requestId: req.id });
    res.setHeader('x-request-id', req.id);
    next();
  };
}
