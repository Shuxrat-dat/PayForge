import { Router } from 'express';

import { authenticate } from '@/middleware/authenticate';
import { validate } from '@/middleware/validate';
import { asyncHandler } from '@/shared/async-handler';

import { changePasswordBody, updateProfileBody } from '../auth/auth.schemas';
import { type AuthService } from '../auth/auth.service';

export function userRoutes(authService: AuthService): Router {
  const router = Router();
  router.use(authenticate());

  router.get(
    '/me',
    asyncHandler(async (req, res) => {
      const user = await authService.getProfile(req.user!.id);
      res.json({ data: user });
    }),
  );

  router.patch(
    '/me',
    validate({ body: updateProfileBody }),
    asyncHandler(async (req, res) => {
      const user = await authService.updateProfile(req.user!.id, req.body);
      res.json({ data: user });
    }),
  );

  router.post(
    '/me/change-password',
    validate({ body: changePasswordBody }),
    asyncHandler(async (req, res) => {
      const { currentPassword, newPassword } = req.body as {
        currentPassword: string;
        newPassword: string;
      };
      await authService.changePassword(
        req.user!.id,
        req.user!.sessionId,
        currentPassword,
        newPassword,
      );
      res.json({ data: { changed: true } });
    }),
  );

  return router;
}
