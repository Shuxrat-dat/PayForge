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

function sendError(
  res: Response,
  status: number,
  body: ErrorBody['error'],
  requestId?: string,
): void {
  res.status(status).json({
    error: {
      ...body,
      ...(requestId ? { requestId } : {}),
    },
  });
}

export function errorHandler() {
  return (error: unknown, req: Request, res: Response, _next: NextFunction): void => {
    if (isAppError(error)) {
      if (error.statusCode === 429 && 'retryAfterSeconds' in error) {
        res.setHeader('Retry-After', String(error.retryAfterSeconds));
      }
      sendError(
        res,
        error.statusCode,
        {
          code: error.code,
          message: error.message,
          ...(error.details !== undefined ? { details: error.details } : {}),
        },
        req.id,
      );
      return;
    }

    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        sendError(
          res,
          409,
          { code: 'conflict', message: 'A resource with these attributes already exists' },
          req.id,
        );
        return;
      }
      if (error.code === 'P2025') {
        sendError(
          res,
          404,
          { code: 'resource_missing', message: 'The requested resource does not exist' },
          req.id,
        );
        return;
      }
    }

    if (error instanceof SyntaxError && 'body' in error) {
      sendError(
        res,
        400,
        { code: 'invalid_json', message: 'Request body is not valid JSON' },
        req.id,
      );
      return;
    }

    const log = req.log ?? logger;
    log.error('unhandled error', {
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    sendError(
      res,
      500,
      {
        code: 'internal_error',
        message: 'Something went wrong on our side. The incident has been logged.',
      },
      req.id,
    );
  };
}
