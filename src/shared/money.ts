import { UnprocessableError } from './errors';

interface CurrencyDefinition {
  name: string;
  decimals: number;
  minCharge: bigint;
}

export const CURRENCIES: Record<string, CurrencyDefinition> = {
  USD: { name: 'US Dollar', decimals: 2, minCharge: 50n },
  EUR: { name: 'Euro', decimals: 2, minCharge: 50n },
  GBP: { name: 'Pound Sterling', decimals: 2, minCharge: 30n },
  CHF: { name: 'Swiss Franc', decimals: 2, minCharge: 50n },
  CAD: { name: 'Canadian Dollar', decimals: 2, minCharge: 50n },
  AUD: { name: 'Australian Dollar', decimals: 2, minCharge: 50n },
  SEK: { name: 'Swedish Krona', decimals: 2, minCharge: 300n },
  NOK: { name: 'Norwegian Krone', decimals: 2, minCharge: 300n },
  PLN: { name: 'Polish Zloty', decimals: 2, minCharge: 200n },
  JPY: { name: 'Japanese Yen', decimals: 0, minCharge: 50n },
  KRW: { name: 'South Korean Won', decimals: 0, minCharge: 600n },
  UZS: { name: 'Uzbekistani Som', decimals: 2, minCharge: 500000n },
};

export const SUPPORTED_CURRENCIES = Object.keys(CURRENCIES);

/** Upper bound so absurd amounts never reach the ledger. */
export const MAX_CHARGE_AMOUNT = 99_999_999_999n;

export function isSupportedCurrency(code: string): boolean {
  return Object.prototype.hasOwnProperty.call(CURRENCIES, code.toUpperCase());
}

export function normalizeCurrency(code: string): string {
  const upper = code.toUpperCase();
  if (!isSupportedCurrency(upper)) {
    throw new UnprocessableError(`Currency '${code}' is not supported`, 'currency_not_supported', {
      supported: SUPPORTED_CURRENCIES,
    });
  }
  return upper;
}

export function assertChargeableAmount(amount: bigint, currency: string): void {
  const code = normalizeCurrency(currency);
  const def = CURRENCIES[code];
  if (!def) {
    throw new UnprocessableError(
      `Currency '${currency}' is not supported`,
      'currency_not_supported',
    );
  }
  if (amount < def.minCharge) {
    throw new UnprocessableError(
      `Amount must be at least ${formatAmount(def.minCharge, code)}`,
      'amount_too_small',
    );
  }
  if (amount > MAX_CHARGE_AMOUNT) {
    throw new UnprocessableError('Amount exceeds the maximum allowed charge', 'amount_too_large');
  }
}

export function formatAmount(amount: bigint, currency: string): string {
  const code = currency.toUpperCase();
  const def = CURRENCIES[code];
  if (!def || def.decimals === 0) {
    return `${amount} ${code}`;
  }
  const divisor = 10n ** BigInt(def.decimals);
  const whole = amount / divisor;
  const fraction = (amount % divisor).toString().padStart(def.decimals, '0');
  return `${whole}.${fraction} ${code}`;
}

/** Platform fee in minor units. Always rounds up (never under-collect). */
export function calculateFee(amount: bigint, feeBps: number): bigint {
  return (amount * BigInt(feeBps) + 9999n) / 10000n;
}
