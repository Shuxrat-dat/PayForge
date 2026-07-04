import { type PaymentMethod } from '@prisma/client';

import { detectCardBrand, luhnValid } from '@/shared/cards';
import { sha256 } from '@/shared/crypto';
import { NotFoundError, UnprocessableError } from '@/shared/errors';
import { generateId, ID_PREFIX } from '@/shared/ids';

import { type CustomerService } from '../customers/customer.service';

import { type PaymentMethodRepository } from './payment-method.repository';

export interface AttachCardInput {
  cardNumber: string;
  expMonth: number;
  expYear: number;
  cvc: string;
  setDefault?: boolean;
}

export class PaymentMethodService {
  constructor(
    private readonly repository: PaymentMethodRepository,
    private readonly customers: CustomerService,
  ) {}

  // Simulated tokenization: the PAN is validated, reduced to brand +
  // last4 + fingerprint and immediately discarded. The CVC is never stored.
  async attach(
    customerPublicId: string,
    merchantId: string,
    input: AttachCardInput,
  ): Promise<PaymentMethodView> {
    const customer = await this.customers.require(customerPublicId, merchantId);
    const card = await this.tokenize(customer.id, input);
    return serializePaymentMethod(card);
  }

  async tokenize(customerId: string, input: AttachCardInput): Promise<PaymentMethod> {
    if (!luhnValid(input.cardNumber)) {
      throw new UnprocessableError('The card number is invalid', 'invalid_card_number');
    }
    assertNotExpired(input.expMonth, input.expYear);

    if (input.setDefault) {
      await this.repository.clearDefault(customerId);
    }
    const existing = await this.repository.listForCustomer(customerId);
    return this.repository.create({
      publicId: generateId(ID_PREFIX.paymentMethod),
      customerId,
      brand: detectCardBrand(input.cardNumber),
      last4: input.cardNumber.slice(-4),
      expMonth: input.expMonth,
      expYear: input.expYear,
      fingerprint: sha256(input.cardNumber),
      isDefault: input.setDefault ?? existing.length === 0,
    });
  }

  async list(customerPublicId: string, merchantId: string): Promise<PaymentMethodView[]> {
    const customer = await this.customers.require(customerPublicId, merchantId);
    const methods = await this.repository.listForCustomer(customer.id);
    return methods.map(serializePaymentMethod);
  }

  async requireUsable(publicId: string, merchantId: string): Promise<PaymentMethod> {
    const method = await this.repository.findByPublicIdForMerchant(publicId, merchantId);
    if (!method || method.detachedAt !== null) {
      throw new NotFoundError('payment method', publicId);
    }
    assertNotExpired(method.expMonth, method.expYear);
    return method;
  }

  async detach(publicId: string, merchantId: string): Promise<void> {
    const method = await this.requireUsable(publicId, merchantId);
    await this.repository.detach(method.id);
  }

  async setDefault(publicId: string, merchantId: string): Promise<PaymentMethodView> {
    const method = await this.requireUsable(publicId, merchantId);
    await this.repository.clearDefault(method.customerId);
    return serializePaymentMethod(await this.repository.setDefault(method.id));
  }
}

function assertNotExpired(expMonth: number, expYear: number): void {
  const now = new Date();
  const endOfMonth = new Date(expYear, expMonth, 0, 23, 59, 59);
  if (endOfMonth < now) {
    throw new UnprocessableError('The card has expired', 'expired_card');
  }
}

export interface PaymentMethodView {
  id: string;
  type: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
  isDefault: boolean;
  createdAt: string;
}

export function serializePaymentMethod(method: PaymentMethod): PaymentMethodView {
  return {
    id: method.publicId,
    type: method.type,
    brand: method.brand,
    last4: method.last4,
    expMonth: method.expMonth,
    expYear: method.expYear,
    isDefault: method.isDefault,
    createdAt: method.createdAt.toISOString(),
  };
}
