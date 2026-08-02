import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';

import { env } from './config/env';
import { type Container } from './container';
import { mountDocs } from './docs/swagger';
import { errorHandler, notFoundHandler } from './middleware/error-handler';
import { requestContext } from './middleware/request-context';
import { requestLogger } from './middleware/request-logger';
import { healthRoutes } from './modules/health/health.routes';
import { buildApiRouter } from './routes';

export function createApp(container: Container): Express {
  const app = express();

  if (env.TRUST_PROXY) {
    app.set('trust proxy', 1);
  }
  app.disable('x-powered-by');

  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGINS.length > 0 ? env.CORS_ORIGINS : false,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser(env.COOKIE_SECRET));
  app.use(requestContext());
  app.use(requestLogger());

  app.get('/', (_req, res) => {
    res.redirect(302, '/docs');
  });

  app.use('/health', healthRoutes());
  mountDocs(app);
  app.use('/api/v1', buildApiRouter(container));

  app.use(notFoundHandler());
  app.use(errorHandler());

  return app;
}
