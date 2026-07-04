import { detectCardBrand, luhnValid, simulateCardOutcome } from '@/shared/cards';

describe('luhnValid', () => {
  it('accepts valid test card numbers', () => {
    expect(luhnValid('4242424242424242')).toBe(true);
    expect(luhnValid('4000000000000002')).toBe(true);
    expect(luhnValid('5555555555554444')).toBe(true);
  });

  it('rejects tampered numbers', () => {
    expect(luhnValid('4242424242424241')).toBe(false);
  });

  it('rejects garbage input', () => {
    expect(luhnValid('')).toBe(false);
    expect(luhnValid('abcd')).toBe(false);
    expect(luhnValid('42')).toBe(false);
  });
});

describe('detectCardBrand', () => {
  it.each([
    ['4242424242424242', 'VISA'],
    ['5555555555554444', 'MASTERCARD'],
    ['2223003122003222', 'MASTERCARD'],
    ['378282246310005', 'AMEX'],
    ['6011111111111117', 'DISCOVER'],
    ['9999999999999999', 'UNKNOWN'],
  ])('%s is %s', (number, brand) => {
    expect(detectCardBrand(number)).toBe(brand);
  });
});

describe('simulateCardOutcome', () => {
  it('approves ordinary cards', () => {
    expect(simulateCardOutcome('4242')).toEqual({ outcome: 'success' });
  });

  it.each([
    ['0002', 'card_declined'],
    ['9995', 'insufficient_funds'],
    ['0069', 'expired_card'],
    ['0119', 'processing_error'],
  ])('declines cards ending %s with %s', (last4, code) => {
    const outcome = simulateCardOutcome(last4);
    expect(outcome.outcome).toBe('decline');
    if (outcome.outcome === 'decline') {
      expect(outcome.code).toBe(code);
    }
  });
});
