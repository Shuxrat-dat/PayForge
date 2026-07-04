import { type CookieOptions, type Request, type Response } from 'express';

import { env } from '@/config/env';
import { asyncHandler } from '@/shared/async-handler';
import { UnauthorizedError } from '@/shared/errors';

import { type RegisterBody } from './auth.schemas';
import { type AuthService, type AuthTokens, type RequestMeta } from './auth.service';

export const REFRESH_COOKIE = 'payforge_refresh';

const cookieOptions: CookieOptions = {
  httpOnly: true,
  secure: env.isProduction,
  sameSite: 'strict',
  path: '/api/v1/auth',
  maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
};

function meta(req: Request): RequestMeta {
  return { ipAddress: req.ip, userAgent: req.header('user-agent') };
}

function setRefreshCookie(res: Response, tokens: AuthTokens): void {
  res.cookie(REFRESH_COOKIE, tokens.refreshToken, cookieOptions);
}

function readRefreshToken(req: Request): string {
  const fromBody = (req.body as { refreshToken?: string } | undefined)?.refreshToken;
  const fromCookie = (req.cookies as Record<string, string> | undefined)?.[REFRESH_COOKIE];
  const token = fromBody ?? fromCookie;
  if (!token) {
    throw new UnauthorizedError('Refresh token is required', 'refresh_token_required');
  }
  return token;
}

export class AuthController {
  constructor(private readonly service: AuthService) {}

  register = asyncHandler(async (req: Request, res: Response) => {
    const user = await this.service.register(req.body as RegisterBody, meta(req));
    res.status(201).json({
      data: user,
      meta: { message: 'Check your inbox to verify your email address' },
    });
  });

  login = asyncHandler(async (req: Request, res: Response) => {
    const { email, password } = req.body as { email: string; password: string };
    const result = await this.service.login(email, password, meta(req));
    setRefreshCookie(res, result.tokens);
    res.json({ data: result });
  });

  refresh = asyncHandler(async (req: Request, res: Response) => {
    const tokens = await this.service.refresh(readRefreshToken(req), meta(req));
    setRefreshCookie(res, tokens);
    res.json({ data: tokens });
  });

  logout = asyncHandler(async (req: Request, res: Response) => {
    await this.service.logout(req.user!.sessionId);
    res.clearCookie(REFRESH_COOKIE, { path: cookieOptions.path });
    res.status(204).send();
  });

  logoutAll = asyncHandler(async (req: Request, res: Response) => {
    const revoked = await this.service.logoutAll(req.user!.id);
    res.clearCookie(REFRESH_COOKIE, { path: cookieOptions.path });
    res.json({ data: { revokedSessions: revoked } });
  });

  verifyEmail = asyncHandler(async (req: Request, res: Response) => {
    await this.service.verifyEmail((req.body as { token: string }).token);
    res.json({ data: { verified: true } });
  });

  resendVerification = asyncHandler(async (req: Request, res: Response) => {
    await this.service.resendVerification((req.body as { email: string }).email);
    res.status(202).json({ data: { status: 'accepted' } });
  });

  forgotPassword = asyncHandler(async (req: Request, res: Response) => {
    await this.service.requestPasswordReset((req.body as { email: string }).email);
    res.status(202).json({ data: { status: 'accepted' } });
  });

  resetPassword = asyncHandler(async (req: Request, res: Response) => {
    const { token, password } = req.body as { token: string; password: string };
    await this.service.resetPassword(token, password);
    res.json({ data: { reset: true } });
  });

  listSessions = asyncHandler(async (req: Request, res: Response) => {
    const sessions = await this.service.listSessions(req.user!.id, req.user!.sessionId);
    res.json({ data: sessions });
  });

  revokeSession = asyncHandler(async (req: Request, res: Response) => {
    await this.service.revokeSession(req.user!.id, req.params.id as string);
    res.status(204).send();
  });
}
