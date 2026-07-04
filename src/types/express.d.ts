import { type Logger } from 'winston';

import { type ApiKeyPrincipal, type UserPrincipal } from './principals';

declare global {
  namespace Express {
    interface Request {
      id: string;
      log: Logger;
      user?: UserPrincipal;
      apiKey?: ApiKeyPrincipal;
      merchantId?: string;
    }
  }
}

export {};
