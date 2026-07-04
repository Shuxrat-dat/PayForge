import { type BillingInterval } from '@prisma/client';

export function advancePeriod(from: Date, interval: BillingInterval, count: number): Date {
  const next = new Date(from);
  switch (interval) {
    case 'DAY':
      next.setUTCDate(next.getUTCDate() + count);
      break;
    case 'WEEK':
      next.setUTCDate(next.getUTCDate() + count * 7);
      break;
    case 'MONTH': {
      // Clamp to the last day of the target month so Jan 31 + 1 month
      // becomes Feb 28/29 instead of Mar 3.
      const day = next.getUTCDate();
      next.setUTCDate(1);
      next.setUTCMonth(next.getUTCMonth() + count);
      const lastDay = new Date(
        Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0),
      ).getUTCDate();
      next.setUTCDate(Math.min(day, lastDay));
      break;
    }
    case 'YEAR':
      next.setUTCFullYear(next.getUTCFullYear() + count);
      break;
  }
  return next;
}
