/**
 * The deferral maths, checked against the three rows of the reference PRAP sheet.
 */

import { describe, expect, it } from 'vitest';
import { allocate, formatSheetMonth } from '../../src/reports/prap.js';
import { formatDecimal5, round } from '../../src/util/money.js';

function split(net: number, start: string, months: number) {
  const from = new Date(`${start}T00:00:00Z`);
  const to = new Date(
    Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + months, from.getUTCDate()),
  );
  const allocation = allocate(net, from, to, months);
  return Object.fromEntries(
    [...allocation.entries()].map(([month, value]) => [month, formatDecimal5(value)]),
  );
}

describe('monthly allocation', () => {
  it('reproduces the 149 EUR subscription invoiced on 26 July', () => {
    expect(split(149, '2026-07-26', 1)).toEqual({
      '07.2026': '20,55172',
      '08.2026': '128,44825',
    });
  });

  it('reproduces the 249 EUR subscription invoiced on 15 July', () => {
    expect(split(249, '2026-07-15', 1)).toEqual({
      '07.2026': '128,79315',
      '08.2026': '120,20694',
    });
  });

  it('reproduces the 249 EUR subscription invoiced on 9 July', () => {
    expect(split(249, '2026-07-09', 1)).toEqual({
      '07.2026': '180,31041',
      '08.2026': '68,68968',
    });
  });

  it('spreads an annual subscription over thirteen month buckets', () => {
    const allocation = allocate(1200, new Date('2026-07-15T00:00:00Z'), new Date('2027-07-15T00:00:00Z'), 12);
    // 30-day months minus one day: 12 * 30 - 1.
    const days = [...allocation.values()].reduce((sum, value) => sum + value, 0);
    expect(allocation.size).toBe(13);
    expect(round(days, 2)).toBe(1200);
    expect([...allocation.keys()][0]).toBe('07.2026');
    expect([...allocation.keys()].at(-1)).toBe('07.2027');
  });

  it('lists the invoice month even when it earns nothing', () => {
    // Invoiced on the 30th: no chargeable day is left in that month under 30-day months.
    // The month is still part of the term and appears with a zero — the reference export
    // writes 0,00000 there, while a month outside the term gets a plain 0.
    const allocation = allocate(300, new Date('2026-07-30T00:00:00Z'), new Date('2026-08-30T00:00:00Z'), 1);
    expect(allocation.get('07.2026')).toBe(0);
    // The daily rate is rounded to five decimals before it is multiplied out, so the sum
    // drifts from the net by a fraction of a cent. The reference export behaves the same
    // way — its 149 EUR row lists 128,44828 as the remainder but 128,44825 for August.
    expect(allocation.get('08.2026')).toBeCloseTo(300, 3);
  });
});

  it('counts the days February actually has in the invoice month', () => {
    // 25 February to 25 March spans 3 + 24 = 27 chargeable days, not 29: the invoice month
    // cannot contribute days it does not have. The daily rate follows from that.
    const allocation = allocate(89, new Date('2025-02-25T00:00:00Z'), new Date('2025-03-25T00:00:00Z'), 1);
    expect(allocation.get('02.2025')).toBeCloseTo(3 * 3.2963, 4);
    expect(allocation.get('03.2025')).toBeCloseTo(79.1112, 4);
  });

describe('formatSheetMonth', () => {
  it('is MM.YYYY', () => {
    expect(formatSheetMonth(new Date('2026-07-01T00:00:00Z'))).toBe('07.2026');
  });
});
