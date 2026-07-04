import { type NextFunction, type Request, type RequestHandler, type Response } from 'express';

const SKIP_PATHS = new Set(['/health/live', '/health/ready']);

export function requestLogger(): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    if (SKIP_PATHS.has(req.path)) {
      next();
      return;
    }
    const startedAt = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'http';
      req.log.log(level, 'request completed', {
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        durationMs: Math.round(durationMs * 10) / 10,
        ip: req.ip,
      });
    });
    next();
  };
}
