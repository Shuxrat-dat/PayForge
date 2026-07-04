import { type BillingInterval, type Plan } from '@prisma/client';

import { ConflictError, NotFoundError } from '@/shared/errors';
import { generateId, ID_PREFIX } from '@/shared/ids';
import { assertChargeableAmount, normalizeCurrency } from '@/shared/money';
import { type Paginated, paginated, type PageParams } from '@/shared/pagination';

import { type MerchantService } from '../merchants/merchant.service';

import { type PlanRepository } from './plan.repository';

export interface CreatePlanInput {
  name: string;
  description?: string;
  amount: bigint;
  currency: string;
  interval: BillingInterval;
  intervalCount?: number;
  trialPeriodDays?: number;
}

export class PlanService {
  constructor(
    private readonly repository: PlanRepository,
    private readonly merchants: MerchantService,
  ) {}

  async create(merchantId: string, input: CreatePlanInput): Promise<PlanView> {
    await this.merchants.requireActive(merchantId);
    const currency = normalizeCurrency(input.currency);
    assertChargeableAmount(input.amount, currency);
    const plan = await this.repository.create({
      publicId: generateId(ID_PREFIX.plan),
      merchantId,
      name: input.name,
      description: input.description,
      amount: input.amount,
      currency,
      interval: input.interval,
      intervalCount: input.intervalCount ?? 1,
      trialPeriodDays: input.trialPeriodDays ?? 0,
    });
    return serializePlan(plan);
  }

  async get(publicId: string, merchantId: string): Promise<PlanView> {
    return serializePlan(await this.require(publicId, merchantId));
  }

  async require(publicId: string, merchantId: string): Promise<Plan> {
    const plan = await this.repository.findByPublicId(publicId, merchantId);
    if (!plan) {
      throw new NotFoundError('plan', publicId);
    }
    return plan;
  }

  async list(
    merchantId: string,
    activeOnly: boolean,
    page: PageParams,
  ): Promise<Paginated<PlanView>> {
    const { rows, total } = await this.repository.list(merchantId, activeOnly, page);
    return paginated(rows.map(serializePlan), total, page);
  }

  async deactivate(publicId: string, merchantId: string): Promise<PlanView> {
    const plan = await this.require(publicId, merchantId);
    const subscribers = await this.repository.subscriptionCount(plan.id);
    if (subscribers > 0) {
      throw new ConflictError(`Plan still has ${subscribers} active subscriptions`, 'plan_in_use');
    }
    return serializePlan(await this.repository.update(plan.id, { active: false }));
  }
}

export interface PlanView {
  id: string;
  name: string;
  description: string | null;
  amount: number;
  currency: string;
  interval: string;
  intervalCount: number;
  trialPeriodDays: number;
  active: boolean;
  createdAt: string;
}

export function serializePlan(plan: Plan): PlanView {
  return {
    id: plan.publicId,
    name: plan.name,
    description: plan.description,
    amount: Number(plan.amount),
    currency: plan.currency,
    interval: plan.interval,
    intervalCount: plan.intervalCount,
    trialPeriodDays: plan.trialPeriodDays,
    active: plan.active,
    createdAt: plan.createdAt.toISOString(),
  };
}
