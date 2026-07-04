import { type Session } from '@prisma/client';

import { env } from '@/config/env';
import { redis } from '@/infra/redis';
import { revokedSessionKey } from '@/middleware/authenticate';
import { QUEUES, type MessageBus } from '@/queues/contracts';
import { randomToken, sha256 } from '@/shared/crypto';
import { BadRequestError, ConflictError, ForbiddenError, UnauthorizedError } from '@/shared/errors';
import { signAccessToken } from '@/shared/jwt';

import { type AuditService } from '../audit/audit.service';

import { type AuthRepository, type UserWithAccess } from './auth.repository';
import { hashPassword, verifyPassword } from './password';

const EMAIL_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;
const DEFAULT_ROLE = 'merchant';

export interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
}

export interface RegisterInput {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface LoginResult {
  user: UserView;
  tokens: AuthTokens;
}

export class AuthService {
  constructor(
    private readonly repository: AuthRepository,
    private readonly bus: MessageBus,
    private readonly audit: AuditService,
  ) {}

  async register(input: RegisterInput, meta: RequestMeta): Promise<UserView> {
    const email = input.email.toLowerCase();
    const existing = await this.repository.findUserByEmail(email);
    if (existing) {
      throw new ConflictError('An account with this email already exists', 'email_taken');
    }

    const user = await this.repository.createUser(
      {
        email,
        passwordHash: await hashPassword(input.password),
        firstName: input.firstName,
        lastName: input.lastName,
      },
      DEFAULT_ROLE,
    );

    await this.issueVerificationEmail(user);

    this.audit.record({
      actorType: 'USER',
      actorId: user.id,
      action: 'user.registered',
      resourceType: 'user',
      resourceId: user.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return serializeUser(user);
  }

  async verifyEmail(rawToken: string): Promise<void> {
    const token = await this.repository.findVerificationToken(sha256(rawToken));
    if (
      !token ||
      token.type !== 'EMAIL_VERIFICATION' ||
      token.usedAt !== null ||
      token.expiresAt < new Date()
    ) {
      throw new BadRequestError(
        'This verification link is invalid or has expired',
        'invalid_verification_token',
      );
    }
    await this.repository.markVerificationTokenUsed(token.id);
    await this.repository.updateUser(token.userId, { emailVerifiedAt: new Date() });
    this.audit.record({
      actorType: 'USER',
      actorId: token.userId,
      action: 'user.email_verified',
      resourceType: 'user',
      resourceId: token.userId,
    });
  }

  async resendVerification(email: string): Promise<void> {
    const user = await this.repository.findUserByEmail(email.toLowerCase());
    if (!user || user.emailVerifiedAt !== null) {
      // Do not leak whether the account exists.
      return;
    }
    await this.repository.deleteOutstandingTokens(user.id, 'EMAIL_VERIFICATION');
    await this.issueVerificationEmail(user);
  }

  async login(email: string, password: string, meta: RequestMeta): Promise<LoginResult> {
    const user = await this.repository.findUserByEmail(email.toLowerCase());
    const passwordValid = user ? await verifyPassword(user.passwordHash, password) : false;
    if (!user || !passwordValid) {
      throw new UnauthorizedError('Invalid email or password', 'invalid_credentials');
    }
    if (user.status === 'SUSPENDED') {
      throw new ForbiddenError('This account has been suspended', 'account_suspended');
    }
    if (user.emailVerifiedAt === null) {
      throw new ForbiddenError(
        'Please verify your email address before signing in',
        'email_not_verified',
      );
    }

    const session = await this.repository.createSession({
      userId: user.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000),
    });
    const tokens = await this.issueTokens(user, session);
    await this.repository.updateUser(user.id, { lastLoginAt: new Date() });

    this.audit.record({
      actorType: 'USER',
      actorId: user.id,
      action: 'user.logged_in',
      resourceType: 'session',
      resourceId: session.id,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return { user: serializeUser(user), tokens };
  }

  async refresh(rawRefreshToken: string, meta: RequestMeta): Promise<AuthTokens> {
    const token = await this.repository.findRefreshTokenByHash(sha256(rawRefreshToken));
    if (!token) {
      throw new UnauthorizedError('Invalid refresh token', 'invalid_refresh_token');
    }

    const { session } = token;

    if (token.consumedAt !== null) {
      // A rotated token came back: either a replay or a stolen token.
      // Kill the whole session chain.
      await this.revokeSessionEverywhere(session.id, 'refresh_token_reuse');
      this.audit.record({
        actorType: 'USER',
        actorId: session.userId,
        action: 'auth.refresh_token_reuse_detected',
        resourceType: 'session',
        resourceId: session.id,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw new UnauthorizedError('Refresh token has already been used', 'refresh_token_reused');
    }

    if (session.revokedAt !== null || session.expiresAt < new Date()) {
      throw new UnauthorizedError('Session is no longer active', 'session_expired');
    }

    const user = await this.repository.findUserById(session.userId);
    if (!user || user.status === 'SUSPENDED') {
      await this.revokeSessionEverywhere(session.id, 'user_suspended');
      throw new UnauthorizedError('Session is no longer active', 'session_expired');
    }

    await this.repository.consumeRefreshToken(token.id);
    await this.repository.touchSession(session.id);
    return this.issueTokens(user, session);
  }

  async logout(sessionId: string): Promise<void> {
    await this.revokeSessionEverywhere(sessionId, 'logout');
  }

  async logoutAll(userId: string): Promise<number> {
    const sessionIds = await this.repository.revokeAllSessions(userId, 'logout_all');
    await Promise.all(sessionIds.map((id) => this.markSessionRevokedInRedis(id)));
    return sessionIds.length;
  }

  async requestPasswordReset(email: string): Promise<void> {
    const user = await this.repository.findUserByEmail(email.toLowerCase());
    if (!user) {
      return;
    }
    await this.repository.deleteOutstandingTokens(user.id, 'PASSWORD_RESET');
    const raw = randomToken(32);
    await this.repository.createVerificationToken({
      userId: user.id,
      type: 'PASSWORD_RESET',
      tokenHash: sha256(raw),
      expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS),
    });
    await this.bus.publish(QUEUES.email, {
      to: user.email,
      template: 'password-reset',
      context: {
        firstName: user.firstName,
        link: `${env.DASHBOARD_URL}/reset-password?token=${raw}`,
      },
    });
  }

  async resetPassword(rawToken: string, newPassword: string): Promise<void> {
    const token = await this.repository.findVerificationToken(sha256(rawToken));
    if (
      !token ||
      token.type !== 'PASSWORD_RESET' ||
      token.usedAt !== null ||
      token.expiresAt < new Date()
    ) {
      throw new BadRequestError(
        'This password reset link is invalid or has expired',
        'invalid_reset_token',
      );
    }

    await this.repository.markVerificationTokenUsed(token.id);
    await this.repository.updateUser(token.userId, {
      passwordHash: await hashPassword(newPassword),
    });
    const sessionIds = await this.repository.revokeAllSessions(token.userId, 'password_reset');
    await Promise.all(sessionIds.map((id) => this.markSessionRevokedInRedis(id)));

    const user = await this.repository.findUserById(token.userId);
    if (user) {
      await this.bus.publish(QUEUES.email, {
        to: user.email,
        template: 'password-changed',
        context: { firstName: user.firstName },
      });
    }
    this.audit.record({
      actorType: 'USER',
      actorId: token.userId,
      action: 'user.password_reset',
      resourceType: 'user',
      resourceId: token.userId,
    });
  }

  async changePassword(
    userId: string,
    sessionId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    const user = await this.repository.findUserById(userId);
    if (!user || !(await verifyPassword(user.passwordHash, currentPassword))) {
      throw new BadRequestError('Current password is incorrect', 'invalid_current_password');
    }
    await this.repository.updateUser(userId, { passwordHash: await hashPassword(newPassword) });
    const otherSessionIds = await this.repository.revokeAllSessions(
      userId,
      'password_changed',
      sessionId,
    );
    await Promise.all(otherSessionIds.map((id) => this.markSessionRevokedInRedis(id)));
    await this.bus.publish(QUEUES.email, {
      to: user.email,
      template: 'password-changed',
      context: { firstName: user.firstName },
    });
    this.audit.record({
      actorType: 'USER',
      actorId: userId,
      action: 'user.password_changed',
      resourceType: 'user',
      resourceId: userId,
    });
  }

  async getProfile(userId: string): Promise<UserView> {
    const user = await this.repository.findUserById(userId);
    if (!user) {
      throw new UnauthorizedError();
    }
    return serializeUser(user);
  }

  async updateProfile(
    userId: string,
    input: { firstName?: string; lastName?: string },
  ): Promise<UserView> {
    await this.repository.updateUser(userId, input);
    return this.getProfile(userId);
  }

  async listSessions(userId: string, currentSessionId: string): Promise<SessionView[]> {
    const sessions = await this.repository.listActiveSessions(userId);
    return sessions.map((session) => serializeSession(session, currentSessionId));
  }

  async revokeSession(userId: string, sessionId: string): Promise<void> {
    const session = await this.repository.findSessionById(sessionId);
    if (!session || session.userId !== userId) {
      throw new BadRequestError('Unknown session', 'invalid_session');
    }
    await this.revokeSessionEverywhere(sessionId, 'revoked_by_user');
  }

  private async issueTokens(user: UserWithAccess, session: Session): Promise<AuthTokens> {
    const roles = user.roles.map((userRole) => userRole.role.name);
    const permissions = [
      ...new Set(
        user.roles.flatMap((userRole) =>
          userRole.role.permissions.map((rolePermission) => rolePermission.permission.key),
        ),
      ),
    ];

    const rawRefreshToken = randomToken(48);
    await this.repository.createRefreshToken({
      sessionId: session.id,
      tokenHash: sha256(rawRefreshToken),
      expiresAt: session.expiresAt,
    });

    return {
      accessToken: signAccessToken({
        sub: user.id,
        email: user.email,
        sid: session.id,
        roles,
        permissions,
      }),
      refreshToken: rawRefreshToken,
      expiresIn: env.JWT_ACCESS_TTL_SECONDS,
    };
  }

  private async issueVerificationEmail(user: UserWithAccess): Promise<void> {
    const raw = randomToken(32);
    await this.repository.createVerificationToken({
      userId: user.id,
      type: 'EMAIL_VERIFICATION',
      tokenHash: sha256(raw),
      expiresAt: new Date(Date.now() + EMAIL_TOKEN_TTL_MS),
    });
    await this.bus.publish(QUEUES.email, {
      to: user.email,
      template: 'verify-email',
      context: {
        firstName: user.firstName,
        link: `${env.DASHBOARD_URL}/verify-email?token=${raw}`,
      },
    });
  }

  private async revokeSessionEverywhere(sessionId: string, reason: string): Promise<void> {
    await this.repository.revokeSession(sessionId, reason);
    await this.markSessionRevokedInRedis(sessionId);
  }

  private async markSessionRevokedInRedis(sessionId: string): Promise<void> {
    await redis.set(revokedSessionKey(sessionId), '1', 'EX', env.JWT_ACCESS_TTL_SECONDS + 60);
  }
}

export interface UserView {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  emailVerified: boolean;
  roles: string[];
  createdAt: string;
}

export interface SessionView {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  lastSeenAt: string;
  createdAt: string;
  current: boolean;
}

function serializeUser(user: UserWithAccess): UserView {
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    emailVerified: user.emailVerifiedAt !== null,
    roles: user.roles.map((userRole) => userRole.role.name),
    createdAt: user.createdAt.toISOString(),
  };
}

function serializeSession(session: Session, currentSessionId: string): SessionView {
  return {
    id: session.id,
    ipAddress: session.ipAddress,
    userAgent: session.userAgent,
    lastSeenAt: session.lastSeenAt.toISOString(),
    createdAt: session.createdAt.toISOString(),
    current: session.id === currentSessionId,
  };
}
