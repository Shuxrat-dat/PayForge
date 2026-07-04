jest.mock('@/infra/redis', () => ({
  redis: {
    set: jest.fn().mockResolvedValue('OK'),
    exists: jest.fn().mockResolvedValue(0),
    del: jest.fn().mockResolvedValue(1),
  },
}));

import { type Session } from '@prisma/client';

import { type AuthRepository, type UserWithAccess } from '@/modules/auth/auth.repository';
import { AuthService } from '@/modules/auth/auth.service';
import { hashPassword } from '@/modules/auth/password';
import { type AuditService } from '@/modules/audit/audit.service';
import { type MessageBus } from '@/queues/contracts';
import { AppError } from '@/shared/errors';
import { verifyAccessToken } from '@/shared/jwt';

const PASSWORD = 'correct-horse-battery-1';
let passwordHash: string;

beforeAll(async () => {
  passwordHash = await hashPassword(PASSWORD);
});

function makeUser(overrides: Partial<UserWithAccess> = {}): UserWithAccess {
  return {
    id: 'user_1',
    email: 'jane@example.com',
    passwordHash,
    firstName: 'Jane',
    lastName: 'Doe',
    status: 'ACTIVE',
    emailVerifiedAt: new Date(),
    lastLoginAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    roles: [
      {
        userId: 'user_1',
        roleId: 'role_1',
        role: {
          id: 'role_1',
          name: 'merchant',
          description: null,
          permissions: [],
        },
      },
    ],
    ...overrides,
  } as UserWithAccess;
}

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    id: 'sess_1',
    userId: 'user_1',
    ipAddress: null,
    userAgent: null,
    lastSeenAt: new Date(),
    expiresAt: new Date(Date.now() + 86_400_000),
    revokedAt: null,
    revokedReason: null,
    createdAt: new Date(),
    ...overrides,
  };
}

interface Setup {
  service: AuthService;
  repository: jest.Mocked<AuthRepository>;
  published: { queue: string; payload: unknown }[];
  audited: string[];
}

function setup(): Setup {
  const repository = {
    createUser: jest.fn(),
    findUserByEmail: jest.fn(),
    findUserById: jest.fn(),
    updateUser: jest.fn(),
    createSession: jest.fn(),
    findSessionById: jest.fn(),
    listActiveSessions: jest.fn(),
    touchSession: jest.fn(),
    revokeSession: jest.fn(),
    revokeAllSessions: jest.fn().mockResolvedValue([]),
    deleteExpiredSessions: jest.fn(),
    createRefreshToken: jest.fn(),
    findRefreshTokenByHash: jest.fn(),
    consumeRefreshToken: jest.fn(),
    createVerificationToken: jest.fn(),
    findVerificationToken: jest.fn(),
    markVerificationTokenUsed: jest.fn(),
    deleteOutstandingTokens: jest.fn(),
  } as unknown as jest.Mocked<AuthRepository>;

  const published: Setup['published'] = [];
  const bus: MessageBus = {
    publish: async (queue, payload) => {
      published.push({ queue, payload });
    },
  };

  const audited: string[] = [];
  const audit = {
    record: (entry: { action: string }) => {
      audited.push(entry.action);
    },
  } as unknown as AuditService;

  return { service: new AuthService(repository, bus, audit), repository, published, audited };
}

describe('AuthService.register', () => {
  it('creates the user and queues a verification email', async () => {
    const { service, repository, published } = setup();
    repository.findUserByEmail.mockResolvedValue(null);
    repository.createUser.mockResolvedValue(makeUser({ emailVerifiedAt: null }));
    repository.createVerificationToken.mockResolvedValue({} as never);

    const user = await service.register(
      { email: 'Jane@Example.com', password: PASSWORD, firstName: 'Jane', lastName: 'Doe' },
      {},
    );

    expect(repository.createUser).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'jane@example.com' }),
      'merchant',
    );
    expect(user.emailVerified).toBe(false);
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({
      queue: 'email',
      payload: expect.objectContaining({ template: 'verify-email', to: 'jane@example.com' }),
    });
    const link = (published[0]?.payload as { context: { link: string } }).context.link;
    expect(link).toContain('/verify-email?token=');
  });

  it('rejects duplicate emails', async () => {
    const { service, repository } = setup();
    repository.findUserByEmail.mockResolvedValue(makeUser());

    await expect(
      service.register(
        { email: 'jane@example.com', password: PASSWORD, firstName: 'J', lastName: 'D' },
        {},
      ),
    ).rejects.toMatchObject({ code: 'email_taken', statusCode: 409 });
  });
});

describe('AuthService.login', () => {
  it('returns tokens with roles baked into the access token', async () => {
    const { service, repository } = setup();
    repository.findUserByEmail.mockResolvedValue(makeUser());
    repository.createSession.mockResolvedValue(makeSession());
    repository.createRefreshToken.mockResolvedValue({} as never);
    repository.updateUser.mockResolvedValue({} as never);

    const result = await service.login('jane@example.com', PASSWORD, {});

    expect(result.tokens.refreshToken).toHaveLength(64);
    const claims = verifyAccessToken(result.tokens.accessToken);
    expect(claims.sub).toBe('user_1');
    expect(claims.sid).toBe('sess_1');
    expect(claims.roles).toEqual(['merchant']);
  });

  it('rejects a wrong password without hinting which field failed', async () => {
    const { service, repository } = setup();
    repository.findUserByEmail.mockResolvedValue(makeUser());

    await expect(service.login('jane@example.com', 'wrong-password-111', {})).rejects.toMatchObject(
      {
        code: 'invalid_credentials',
        statusCode: 401,
      },
    );
  });

  it('rejects unverified accounts', async () => {
    const { service, repository } = setup();
    repository.findUserByEmail.mockResolvedValue(makeUser({ emailVerifiedAt: null }));

    await expect(service.login('jane@example.com', PASSWORD, {})).rejects.toMatchObject({
      code: 'email_not_verified',
    });
  });

  it('rejects suspended accounts', async () => {
    const { service, repository } = setup();
    repository.findUserByEmail.mockResolvedValue(makeUser({ status: 'SUSPENDED' }));

    await expect(service.login('jane@example.com', PASSWORD, {})).rejects.toMatchObject({
      code: 'account_suspended',
      statusCode: 403,
    });
  });
});

describe('AuthService.refresh', () => {
  it('rotates the refresh token', async () => {
    const { service, repository } = setup();
    repository.findRefreshTokenByHash.mockResolvedValue({
      id: 'rt_1',
      sessionId: 'sess_1',
      tokenHash: 'hash',
      expiresAt: new Date(Date.now() + 86_400_000),
      consumedAt: null,
      createdAt: new Date(),
      session: makeSession(),
    });
    repository.findUserById.mockResolvedValue(makeUser());
    repository.createRefreshToken.mockResolvedValue({} as never);

    const tokens = await service.refresh('raw-refresh-token', {});

    expect(repository.consumeRefreshToken).toHaveBeenCalledWith('rt_1');
    expect(repository.createRefreshToken).toHaveBeenCalled();
    expect(tokens.accessToken).toBeTruthy();
  });

  it('revokes the whole session when a consumed token is replayed', async () => {
    const { service, repository, audited } = setup();
    repository.findRefreshTokenByHash.mockResolvedValue({
      id: 'rt_1',
      sessionId: 'sess_1',
      tokenHash: 'hash',
      expiresAt: new Date(Date.now() + 86_400_000),
      consumedAt: new Date(),
      createdAt: new Date(),
      session: makeSession(),
    });
    repository.revokeSession.mockResolvedValue(makeSession({ revokedAt: new Date() }));

    await expect(service.refresh('stolen-token', {})).rejects.toMatchObject({
      code: 'refresh_token_reused',
    });
    expect(repository.revokeSession).toHaveBeenCalledWith('sess_1', 'refresh_token_reuse');
    expect(audited).toContain('auth.refresh_token_reuse_detected');
  });

  it('rejects unknown tokens', async () => {
    const { service, repository } = setup();
    repository.findRefreshTokenByHash.mockResolvedValue(null);

    await expect(service.refresh('nope', {})).rejects.toBeInstanceOf(AppError);
  });
});
