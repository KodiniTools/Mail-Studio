import { describe, expect, it } from 'vitest';
import { dueState, formatAmount, formatIban, openTotals } from '../src/utils';

describe('Rechnungs-Helfer', () => {
  it('formatiert Betraege und IBAN', () => {
    expect(formatAmount(1234.5, 'CHF')).toBe('CHF 1’234.50');
    expect(formatAmount(99, 'EUR')).toBe('EUR 99.00');
    expect(formatAmount(1234567.891, 'CHF')).toBe('CHF 1’234’567.89');
    expect(formatAmount(null, 'CHF')).toBe('CHF ?');
    expect(formatIban('ch93 0076 2011 6238 5295 7')).toBe('CH93 0076 2011 6238 5295 7');
  });

  it('dueState zaehlt in lokalen Kalendertagen', () => {
    const now = new Date(2026, 11, 10, 23, 30);
    expect(dueState('2026-12-09', now)).toBe('overdue');
    expect(dueState('2026-12-10', now)).toBe('soon');
    expect(dueState('2026-12-17', now)).toBe('soon');
    expect(dueState('2026-12-18', now)).toBe('later');
    expect(dueState('', now)).toBe('none');
    expect(dueState('31.12.2026', now)).toBe('none');
  });

  it('openTotals summiert nur offene Rechnungen je Waehrung', () => {
    expect(
      openTotals([
        { amount: 0.1, currency: 'CHF', status: 'open' },
        { amount: 0.2, currency: 'CHF', status: 'open' },
        { amount: 50, currency: 'EUR', status: 'open' },
        { amount: 999, currency: 'CHF', status: 'paid' },
        { amount: null, currency: 'CHF', status: 'open' },
      ]),
    ).toEqual(['CHF 0.30', 'EUR 50.00']);
    expect(openTotals([])).toEqual([]);
  });
});
