import { randomBytes } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

export const ID_PREFIX = {
  merchant: 'mch',
  customer: 'cus',
  paymentMethod: 'pm',
  paymentIntent: 'pi',
  payment: 'py',
  checkoutSession: 'cs',
  plan: 'plan',
  subscription: 'sub',
  invoice: 'in',
  refund: 're',
  dispute: 'dp',
  wallet: 'wal',
  transaction: 'txn',
  webhookEndpoint: 'we',
  webhookEvent: 'evt',
} as const;

export type IdPrefix = (typeof ID_PREFIX)[keyof typeof ID_PREFIX];

export function randomAlphanumeric(length: number): string {
  const chars: string[] = [];
  while (chars.length < length) {
    for (const byte of randomBytes(length)) {
      // 248 is the largest multiple of 62 below 256; rejecting bytes above it
      // keeps the distribution uniform across the alphabet.
      if (byte < 248) {
        chars.push(ALPHABET[byte % 62] as string);
        if (chars.length === length) break;
      }
    }
  }
  return chars.join('');
}

export function generateId(prefix: IdPrefix, entropy = 24): string {
  return `${prefix}_${randomAlphanumeric(entropy)}`;
}

export function generateClientSecret(publicId: string): string {
  return `${publicId}_secret_${randomAlphanumeric(24)}`;
}
