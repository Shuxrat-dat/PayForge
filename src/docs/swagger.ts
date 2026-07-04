import { type Express } from 'express';
import swaggerUi from 'swagger-ui-express';

import { openApiDocument } from './openapi';

export function mountDocs(app: Express): void {
  app.get('/docs/openapi.json', (_req, res) => {
    res.json(openApiDocument);
  });
  app.use(
    '/docs',
    swaggerUi.serve,
    swaggerUi.setup(openApiDocument, {
      customSiteTitle: 'Payforge API Reference',
      swaggerOptions: { displayRequestDuration: true, persistAuthorization: true },
    }),
  );
}
