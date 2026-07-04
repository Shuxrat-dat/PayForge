import { type ApiKey, type ApiKeyType } from '@prisma/client';

import { sha256 } from '@/shared/crypto';
import { BadRequestError, NotFoundError } from '@/shared/errors';
import { randomAlphanumeric } from '@/shared/ids';

import { type AuditService } from '../audit/audit.service';

import { type ApiKeyRepository } from './api-key.repository';

export interface CreateApiKeyInput {
  name: string;
  type: ApiKeyType;
  expiresAt?: Date;
}

export class ApiKeyService {
  constructor(
    private readonly repository: ApiKeyRepository,
    private readonly audit: AuditService,
  ) {}

  async create(
    merchantId: string,
    userId: string,
    input: CreateApiKeyInput,
  ): Promise<ApiKeyView & { key: string }> {
    const rawKey = `${input.type === 'SECRET' ? 'sk' : 'pk'}_test_${randomAlphanumeric(32)}`;
    const apiKey = await this.repository.create({
      merchantId,
      name: input.name,
      type: input.type,
      prefix: rawKey.slice(0, 12),
      keyHash: sha256(rawKey),
      last4: rawKey.slice(-4),
      expiresAt: input.expiresAt,
      createdBy: userId,
    });
    this.audit.record({
      actorType: 'USER',
      actorId: userId,
      merchantId,
      action: 'api_key.created',
      resourceType: 'api_key',
      resourceId: apiKey.id,
      metadata: { type: input.type, name: input.name },
    });
    // The full key is shown exactly once; only its hash is stored.
    return { ...serializeApiKey(apiKey), key: rawKey };
  }

  async list(merchantId: string): Promise<ApiKeyView[]> {
    const keys = await this.repository.list(merchantId);
    return keys.map(serializeApiKey);
  }

  async revoke(id: string, merchantId: string, userId: string): Promise<ApiKeyView> {
    const apiKey = await this.requireKey(id, merchantId);
    if (apiKey.revokedAt !== null) {
      throw new BadRequestError('API key is already revoked', 'api_key_revoked');
    }
    const revoked = await this.repository.revoke(apiKey.id);
    this.audit.record({
      actorType: 'USER',
      actorId: userId,
      merchantId,
      action: 'api_key.revoked',
      resourceType: 'api_key',
      resourceId: apiKey.id,
    });
    return serializeApiKey(revoked);
  }

  async roll(
    id: string,
    merchantId: string,
    userId: string,
  ): Promise<ApiKeyView & { key: string }> {
    const apiKey = await this.requireKey(id, merchantId);
    if (apiKey.revokedAt === null) {
      await this.repository.revoke(apiKey.id);
    }
    return this.create(merchantId, userId, {
      name: apiKey.name,
      type: apiKey.type,
      expiresAt: apiKey.expiresAt ?? undefined,
    });
  }

  private async requireKey(id: string, merchantId: string): Promise<ApiKey> {
    const apiKey = await this.repository.findById(id, merchantId);
    if (!apiKey) {
      throw new NotFoundError('API key', id);
    }
    return apiKey;
  }
}

export interface ApiKeyView {
  id: string;
  name: string;
  type: string;
  prefix: string;
  last4: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

function serializeApiKey(apiKey: ApiKey): ApiKeyView {
  return {
    id: apiKey.id,
    name: apiKey.name,
    type: apiKey.type,
    prefix: apiKey.prefix,
    last4: apiKey.last4,
    lastUsedAt: apiKey.lastUsedAt?.toISOString() ?? null,
    expiresAt: apiKey.expiresAt?.toISOString() ?? null,
    revokedAt: apiKey.revokedAt?.toISOString() ?? null,
    createdAt: apiKey.createdAt.toISOString(),
  };
}
