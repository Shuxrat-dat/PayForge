import { type Customer, type Prisma } from '@prisma/client';

import { NotFoundError } from '@/shared/errors';
import { generateId, ID_PREFIX } from '@/shared/ids';
import { type Paginated, paginated, type PageParams } from '@/shared/pagination';

import { type AuditService } from '../audit/audit.service';
import { type WebhookService } from '../webhooks/webhook.service';

import { type CustomerFilters, type CustomerRepository } from './customer.repository';

export interface CustomerInput {
  email: string;
  name?: string;
  phone?: string;
  description?: string;
  metadata?: Record<string, unknown>;
}

export class CustomerService {
  constructor(
    private readonly repository: CustomerRepository,
    private readonly webhooks: WebhookService,
    private readonly audit: AuditService,
  ) {}

  async create(merchantId: string, input: CustomerInput): Promise<CustomerView> {
    const customer = await this.repository.create({
      publicId: generateId(ID_PREFIX.customer),
      merchantId,
      email: input.email.toLowerCase(),
      name: input.name,
      phone: input.phone,
      description: input.description,
      metadata: input.metadata as Prisma.InputJsonValue | undefined,
    });
    const view = serializeCustomer(customer);
    await this.webhooks.emit(merchantId, 'customer.created', { ...view });
    this.audit.record({
      actorType: 'API_KEY',
      merchantId,
      action: 'customer.created',
      resourceType: 'customer',
      resourceId: customer.publicId,
    });
    return view;
  }

  async getOrCreateByEmail(merchantId: string, email: string, name?: string): Promise<Customer> {
    const normalized = email.toLowerCase();
    const existing = await this.repository.findByEmail(merchantId, normalized);
    if (existing) {
      return existing;
    }
    const customer = await this.repository.create({
      publicId: generateId(ID_PREFIX.customer),
      merchantId,
      email: normalized,
      name,
      description: 'Created during checkout',
    });
    await this.webhooks.emit(merchantId, 'customer.created', {
      ...serializeCustomer(customer),
    });
    return customer;
  }

  async get(publicId: string, merchantId: string): Promise<CustomerView> {
    return serializeCustomer(await this.require(publicId, merchantId));
  }

  async require(publicId: string, merchantId: string): Promise<Customer> {
    const customer = await this.repository.findByPublicId(publicId, merchantId);
    if (!customer) {
      throw new NotFoundError('customer', publicId);
    }
    return customer;
  }

  async list(
    merchantId: string,
    filters: CustomerFilters,
    page: PageParams,
  ): Promise<Paginated<CustomerView>> {
    const { rows, total } = await this.repository.list(merchantId, filters, page);
    return paginated(rows.map(serializeCustomer), total, page);
  }

  async update(
    publicId: string,
    merchantId: string,
    input: Partial<CustomerInput>,
  ): Promise<CustomerView> {
    const customer = await this.require(publicId, merchantId);
    const updated = await this.repository.update(customer.id, {
      ...input,
      email: input.email?.toLowerCase(),
      metadata: input.metadata as Prisma.InputJsonValue | undefined,
    });
    return serializeCustomer(updated);
  }

  async delete(publicId: string, merchantId: string): Promise<void> {
    const customer = await this.require(publicId, merchantId);
    await this.repository.softDelete(customer.id);
    this.audit.record({
      actorType: 'API_KEY',
      merchantId,
      action: 'customer.deleted',
      resourceType: 'customer',
      resourceId: customer.publicId,
    });
  }
}

export interface CustomerView {
  id: string;
  email: string;
  name: string | null;
  phone: string | null;
  description: string | null;
  metadata: unknown;
  createdAt: string;
}

export function serializeCustomer(customer: Customer): CustomerView {
  return {
    id: customer.publicId,
    email: customer.email,
    name: customer.name,
    phone: customer.phone,
    description: customer.description,
    metadata: customer.metadata,
    createdAt: customer.createdAt.toISOString(),
  };
}
