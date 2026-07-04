import { type MerchantStatus, type UserStatus } from '@prisma/client';

import { NotFoundError, UnprocessableError } from '@/shared/errors';
import { type Paginated, paginated, type PageParams } from '@/shared/pagination';

import { type AuditService } from '../audit/audit.service';
import { type AuthService } from '../auth/auth.service';
import { type NotificationService } from '../notifications/notification.service';

import {
  type AdminMerchantRow,
  type AdminRepository,
  type AdminUserRow,
  type MerchantAdminFilters,
  type UserFilters,
} from './admin.repository';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export class AdminService {
  constructor(
    private readonly repository: AdminRepository,
    private readonly auth: AuthService,
    private readonly notifications: NotificationService,
    private readonly audit: AuditService,
  ) {}

  async listUsers(filters: UserFilters, page: PageParams): Promise<Paginated<AdminUserView>> {
    const { rows, total } = await this.repository.listUsers(filters, page);
    return paginated(rows.map(serializeAdminUser), total, page);
  }

  async setUserStatus(adminId: string, userId: string, status: UserStatus): Promise<AdminUserView> {
    const user = await this.repository.findUserById(userId);
    if (!user) {
      throw new NotFoundError('user', userId);
    }
    if (user.id === adminId) {
      throw new UnprocessableError('You cannot change your own account status', 'self_action');
    }
    const updated = await this.repository.updateUserStatus(userId, status);
    if (status === 'SUSPENDED') {
      await this.auth.logoutAll(userId);
    }
    this.audit.record({
      actorType: 'USER',
      actorId: adminId,
      action: status === 'SUSPENDED' ? 'admin.user_suspended' : 'admin.user_reinstated',
      resourceType: 'user',
      resourceId: userId,
    });
    return serializeAdminUser(updated);
  }

  async listMerchants(
    filters: MerchantAdminFilters,
    page: PageParams,
  ): Promise<Paginated<AdminMerchantView>> {
    const { rows, total } = await this.repository.listMerchants(filters, page);
    return paginated(rows.map(serializeAdminMerchant), total, page);
  }

  async setMerchantStatus(
    adminId: string,
    merchantPublicId: string,
    status: MerchantStatus,
  ): Promise<AdminMerchantView> {
    const merchant = await this.repository.findMerchantByPublicId(merchantPublicId);
    if (!merchant) {
      throw new NotFoundError('merchant', merchantPublicId);
    }
    if (merchant.status === status) {
      throw new UnprocessableError(`Merchant is already ${status}`, 'status_unchanged');
    }
    const updated = await this.repository.updateMerchantStatus(merchant.id, status);

    const messages: Record<MerchantStatus, { title: string; body: string }> = {
      ACTIVE: {
        title: 'Merchant account approved',
        body: `${merchant.businessName} can now accept payments.`,
      },
      SUSPENDED: {
        title: 'Merchant account suspended',
        body: `${merchant.businessName} has been suspended. Contact support for details.`,
      },
      PENDING: {
        title: 'Merchant account under review',
        body: `${merchant.businessName} has been moved back to review.`,
      },
    };
    await this.notifications.dispatch({
      userId: merchant.owner.id,
      type: 'SYSTEM',
      ...messages[status],
      data: { merchantId: merchant.publicId, status },
    });
    this.audit.record({
      actorType: 'USER',
      actorId: adminId,
      merchantId: merchant.id,
      action: 'admin.merchant_status_changed',
      resourceType: 'merchant',
      resourceId: merchant.publicId,
      metadata: { from: merchant.status, to: status },
    });
    return serializeAdminMerchant(updated);
  }

  async platformStats(): Promise<PlatformStatsView> {
    const stats = await this.repository.platformStats(new Date(Date.now() - THIRTY_DAYS_MS));
    return {
      users: stats.users,
      merchants: Object.fromEntries(
        stats.merchantsByStatus.map((row) => [row.status, row._count._all]),
      ),
      last30Days: stats.chargeVolume.map((row) => ({
        currency: row.currency,
        payments: row._count._all,
        volume: Number(row._sum.amount ?? 0n),
        fees: Number(row._sum.feeAmount ?? 0n),
      })),
      openDisputes: stats.openDisputes,
      failedWebhookDeliveries: stats.failedWebhooks,
    };
  }
}

export interface AdminUserView {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  status: string;
  emailVerified: boolean;
  roles: string[];
  merchant: { id: string; businessName: string; status: string } | null;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface AdminMerchantView {
  id: string;
  businessName: string;
  country: string;
  defaultCurrency: string;
  status: string;
  feeBps: number;
  owner: { id: string; email: string; name: string };
  createdAt: string;
}

export interface PlatformStatsView {
  users: number;
  merchants: Record<string, number>;
  last30Days: { currency: string; payments: number; volume: number; fees: number }[];
  openDisputes: number;
  failedWebhookDeliveries: number;
}

function serializeAdminUser(user: AdminUserRow): AdminUserView {
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    status: user.status,
    emailVerified: user.emailVerifiedAt !== null,
    roles: user.roles.map((userRole) => userRole.role.name),
    merchant: user.merchant
      ? {
          id: user.merchant.publicId,
          businessName: user.merchant.businessName,
          status: user.merchant.status,
        }
      : null,
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    createdAt: user.createdAt.toISOString(),
  };
}

function serializeAdminMerchant(merchant: AdminMerchantRow): AdminMerchantView {
  return {
    id: merchant.publicId,
    businessName: merchant.businessName,
    country: merchant.country,
    defaultCurrency: merchant.defaultCurrency,
    status: merchant.status,
    feeBps: merchant.feeBps,
    owner: {
      id: merchant.owner.id,
      email: merchant.owner.email,
      name: `${merchant.owner.firstName} ${merchant.owner.lastName}`,
    },
    createdAt: merchant.createdAt.toISOString(),
  };
}
