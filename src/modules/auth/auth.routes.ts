import { Router } from 'express';

import { authenticate } from '@/middleware/authenticate';
import { authLimiter, byIpAndEmail, loginLimiter, rateLimit } from '@/middleware/rate-limit';
import { validate } from '@/middleware/validate';

import { type AuthController } from './auth.controller';
import {
  emailBody,
  loginBody,
  refreshBody,
  registerBody,
  resetPasswordBody,
  verifyEmailBody,
} from './auth.schemas';

export function authRoutes(controller: AuthController): Router {
  const router = Router();

  router.post(
    '/register',
    rateLimit(authLimiter),
    validate({ body: registerBody }),
    controller.register,
  );
  router.post(
    '/login',
    rateLimit(loginLimiter, byIpAndEmail),
    validate({ body: loginBody }),
    controller.login,
  );
  router.post(
    '/refresh',
    rateLimit(authLimiter),
    validate({ body: refreshBody }),
    controller.refresh,
  );
  router.post('/logout', authenticate(), controller.logout);
  router.post('/logout-all', authenticate(), controller.logoutAll);

  router.post(
    '/verify-email',
    rateLimit(authLimiter),
    validate({ body: verifyEmailBody }),
    controller.verifyEmail,
  );
  router.post(
    '/resend-verification',
    rateLimit(authLimiter),
    validate({ body: emailBody }),
    controller.resendVerification,
  );
  router.post(
    '/forgot-password',
    rateLimit(authLimiter),
    validate({ body: emailBody }),
    controller.forgotPassword,
  );
  router.post(
    '/reset-password',
    rateLimit(authLimiter),
    validate({ body: resetPasswordBody }),
    controller.resetPassword,
  );

  router.get('/sessions', authenticate(), controller.listSessions);
  router.delete('/sessions/:id', authenticate(), controller.revokeSession);

  return router;
}
