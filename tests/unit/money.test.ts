import { AppError } from '@/shared/errors';
import {
  assertChargeableAmount,
  calculateFee,
  formatAmount,
  normalizeCurrency,
} from '@/shared/money';

describe('normalizeCurrency', () => {
  it('uppercases known currencies', () => {
    expect(normalizeCurrency('usd')).toBe('USD');
    expect(normalizeCurrency('EUR')).toBe('EUR');
  });

  it('rejects unknown currencies with a typed error', () => {
    expect(() => normalizeCurrency('XXX')).toThrow(AppError);
    try {
      normalizeCurrency('XXX');
    } catch (error) {
      expect((error as AppError).code).toBe('currency_not_supported');
      expect((error as AppError).statusCode).toBe(422);
    }
  });
});

describe('assertChargeableAmount', () => {
  it('accepts a normal charge', () => {
    expect(() => assertChargeableAmount(1000n, 'USD')).not.toThrow();
  });

  it('rejects amounts below the per-currency minimum', () => {
    expect(() => assertChargeableAmount(49n, 'USD')).toThrow(/at least/);
  });

  it('rejects absurdly large amounts', () => {
    expect(() => assertChargeableAmount(100_000_000_000n, 'USD')).toThrow(/maximum/);
  });
});

describe('formatAmount', () => {
  it('formats two-decimal currencies', () => {
    expect(formatAmount(123456n, 'USD')).toBe('1234.56 USD');
    expect(formatAmount(5n, 'EUR')).toBe('0.05 EUR');
  });

  it('formats zero-decimal currencies without a fraction', () => {
    expect(formatAmount(5000n, 'JPY')).toBe('5000 JPY');
  });
});

describe('calculateFee', () => {
  it('applies basis points', () => {
    expect(calculateFee(10000n, 250)).toBe(250n);
  });

  it('rounds up so the platform never undercollects', () => {
    // 999 * 250 / 10000 = 24.975 -> 25
    expect(calculateFee(999n, 250)).toBe(25n);
    // 1 * 1 / 10000 = 0.0001 -> 1
    expect(calculateFee(1n, 1)).toBe(1n);
  });

  it('returns zero for a zero fee rate', () => {
    expect(calculateFee(10000n, 0)).toBe(0n);
  });
});
