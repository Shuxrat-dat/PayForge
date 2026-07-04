import { Prisma } from '@prisma/client';
import { type NextFunction, type Request, type RequestHandler, type Response } from 'express';

import { logger } from '@/config/logger';
import { isAppError, NotFoundError } from '@/shared/errors';

interface ErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId?: string;
  };
}

export function notFoundHandler(): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    next(new NotFoundError('route', `${req.method} ${req.path}`));
  };
}

export function errorHandler() {
  return (error: unknown, req: Request, res: Response, _next: NextFunction): void => {
    if (isAppError(error)) {
      if (error.statusCode === 429 && 'retryAfterSeconds' in error) {
        res.setHeader('Retry-After', String(error.retryAfterSeconds));
      }
      const body: ErrorBody = {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details !== undefined ? { details: error.details } : {}),
        },
      };
      res.status(error.statusCode).json(body);
      return;
    }

    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        res.status(409).json({
          error: { code: 'conflict', message: 'A resource with these attributes already exists' },
        });
        return;
      }
      if (error.code === 'P2025') {
        res.status(404).json({
          error: { code: 'resource_missing', message: 'The requested resource does not exist' },
        });
        return;
      }
    }

    if (error instanceof SyntaxError && 'body' in error) {
      res.status(400).json({
        error: { code: 'invalid_json', message: 'Request body is not valid JSON' },
      });
      return;
    }

    const log = req.log ?? logger;
    log.error('unhandled error', {
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    res.status(500).json({
      error: {
        code: 'internal_error',
        message: 'Something went wrong on our side. The incident has been logged.',
        requestId: req.id,
      },
    });
  };
}
