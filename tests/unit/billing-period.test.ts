import { advancePeriod } from '@/modules/subscriptions/billing-period';

describe('advancePeriod', () => {
  it('adds days and weeks', () => {
    const from = new Date('2026-01-15T00:00:00Z');
    expect(advancePeriod(from, 'DAY', 10).toISOString()).toBe('2026-01-25T00:00:00.000Z');
    expect(advancePeriod(from, 'WEEK', 2).toISOString()).toBe('2026-01-29T00:00:00.000Z');
  });

  it('adds months', () => {
    const from = new Date('2026-03-10T12:00:00Z');
    expect(advancePeriod(from, 'MONTH', 1).toISOString()).toBe('2026-04-10T12:00:00.000Z');
  });

  it('clamps to the end of shorter months', () => {
    const jan31 = new Date('2026-01-31T00:00:00Z');
    expect(advancePeriod(jan31, 'MONTH', 1).toISOString()).toBe('2026-02-28T00:00:00.000Z');
  });

  it('handles leap years when clamping', () => {
    const jan31 = new Date('2028-01-31T00:00:00Z');
    expect(advancePeriod(jan31, 'MONTH', 1).toISOString()).toBe('2028-02-29T00:00:00.000Z');
  });

  it('adds years', () => {
    const from = new Date('2026-06-01T00:00:00Z');
    expect(advancePeriod(from, 'YEAR', 1).toISOString()).toBe('2027-06-01T00:00:00.000Z');
  });

  it('respects interval counts', () => {
    const from = new Date('2026-01-01T00:00:00Z');
    expect(advancePeriod(from, 'MONTH', 3).toISOString()).toBe('2026-04-01T00:00:00.000Z');
  });
});
