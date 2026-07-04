import {
  Prisma,
  type PrismaClient,
  type RefreshToken,
  type Session,
  type User,
  type VerificationToken,
  type VerificationTokenType,
} from '@prisma/client';

const userWithAccess = Prisma.validator<Prisma.UserDefaultArgs>()({
  include: {
    roles: {
      include: {
        role: {
          include: { permissions: { include: { permission: true } } },
        },
      },
    },
  },
});

export type UserWithAccess = Prisma.UserGetPayload<typeof userWithAccess>;
export type RefreshTokenWithSession = RefreshToken & { session: Session };

export class AuthRepository {
  constructor(private readonly db: PrismaClient) {}

  async createUser(
    data: Pick<User, 'email' | 'passwordHash' | 'firstName' | 'lastName'>,
    roleName: string,
  ): Promise<UserWithAccess> {
    return this.db.user.create({
      data: {
        ...data,
        roles: { create: { role: { connect: { name: roleName } } } },
      },
      ...userWithAccess,
    });
  }

  async findUserByEmail(email: string): Promise<UserWithAccess | null> {
    return this.db.user.findUnique({ where: { email }, ...userWithAccess });
  }

  async findUserById(id: string): Promise<UserWithAccess | null> {
    return this.db.user.findUnique({ where: { id }, ...userWithAccess });
  }

  async updateUser(id: string, data: Prisma.UserUncheckedUpdateInput): Promise<User> {
    return this.db.user.update({ where: { id }, data });
  }

  async createSession(data: {
    userId: string;
    ipAddress?: string;
    userAgent?: string;
    expiresAt: Date;
  }): Promise<Session> {
    return this.db.session.create({ data });
  }

  async findSessionById(id: string): Promise<Session | null> {
    return this.db.session.findUnique({ where: { id } });
  }

  async listActiveSessions(userId: string): Promise<Session[]> {
    return this.db.session.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { lastSeenAt: 'desc' },
    });
  }

  async touchSession(id: string): Promise<void> {
    await this.db.session.update({ where: { id }, data: { lastSeenAt: new Date() } });
  }

  async revokeSession(id: string, reason: string): Promise<Session> {
    return this.db.session.update({
      where: { id },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
  }

  async revokeAllSessions(userId: string, reason: string, exceptId?: string): Promise<string[]> {
    const sessions = await this.db.session.findMany({
      where: { userId, revokedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { id: true },
    });
    await this.db.session.updateMany({
      where: { id: { in: sessions.map((session) => session.id) } },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
    return sessions.map((session) => session.id);
  }

  async deleteExpiredSessions(olderThan: Date): Promise<number> {
    const result = await this.db.session.deleteMany({
      where: { expiresAt: { lt: olderThan } },
    });
    return result.count;
  }

  async createRefreshToken(data: {
    sessionId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<RefreshToken> {
    return this.db.refreshToken.create({ data });
  }

  async findRefreshTokenByHash(tokenHash: string): Promise<RefreshTokenWithSession | null> {
    return this.db.refreshToken.findUnique({
      where: { tokenHash },
      include: { session: true },
    });
  }

  async consumeRefreshToken(id: string): Promise<void> {
    await this.db.refreshToken.update({ where: { id }, data: { consumedAt: new Date() } });
  }

  async createVerificationToken(data: {
    userId: string;
    type: VerificationTokenType;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<VerificationToken> {
    return this.db.verificationToken.create({ data });
  }

  async findVerificationToken(tokenHash: string): Promise<VerificationToken | null> {
    return this.db.verificationToken.findUnique({ where: { tokenHash } });
  }

  async markVerificationTokenUsed(id: string): Promise<void> {
    await this.db.verificationToken.update({ where: { id }, data: { usedAt: new Date() } });
  }

  async deleteOutstandingTokens(userId: string, type: VerificationTokenType): Promise<void> {
    await this.db.verificationToken.deleteMany({ where: { userId, type, usedAt: null } });
  }
}
