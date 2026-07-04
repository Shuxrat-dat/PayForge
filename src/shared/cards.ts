import { type CardBrand } from '@prisma/client';

// The platform is simulation-only: primary account numbers are never stored.
// Well-known test numbers steer the simulated card network's response, the
// same way Stripe's 4242/4000 test cards do.

export function luhnValid(cardNumber: string): boolean {
  if (!/^\d{12,19}$/.test(cardNumber)) {
    return false;
  }
  let sum = 0;
  let double = false;
  for (let i = cardNumber.length - 1; i >= 0; i -= 1) {
    let digit = Number(cardNumber[i]);
    if (double) {
      digit *= 2;
      if (digit > 9) {
        digit -= 9;
      }
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

export function detectCardBrand(cardNumber: string): CardBrand {
  if (/^4/.test(cardNumber)) {
    return 'VISA';
  }
  if (/^(5[1-5]|2(22[1-9]|2[3-9]\d|[3-6]\d{2}|7[0-1]\d|720))/.test(cardNumber)) {
    return 'MASTERCARD';
  }
  if (/^3[47]/.test(cardNumber)) {
    return 'AMEX';
  }
  if (/^(6011|64[4-9]|65)/.test(cardNumber)) {
    return 'DISCOVER';
  }
  return 'UNKNOWN';
}

export type CardOutcome =
  { outcome: 'success' } | { outcome: 'decline'; code: string; message: string };

const DECLINE_MAP: Record<string, { code: string; message: string }> = {
  '0002': { code: 'card_declined', message: 'Your card was declined' },
  '9995': { code: 'insufficient_funds', message: 'Your card has insufficient funds' },
  '0069': { code: 'expired_card', message: 'Your card has expired' },
  '0119': { code: 'processing_error', message: 'An error occurred while processing your card' },
};

export function simulateCardOutcome(last4: string): CardOutcome {
  const decline = DECLINE_MAP[last4];
  return decline ? { outcome: 'decline', ...decline } : { outcome: 'success' };
}
