import { describe, expect, it } from 'vitest';
import {
  addMonths,
  formatBelegdatum,
  formatCompactDate,
  formatExtfTimestamp,
  formatIsoWeek,
  isoWeekEnd,
  isoWeekStart,
  formatIsoDate,
  lastCompletedMonth,
  periodFromDates,
  periodFromMonth,
  toExcelSerial,
} from '../../src/util/date.js';

describe('periodFromMonth', () => {
  it('covers the whole month in UTC', () => {
    const period = periodFromMonth('2026-07');
    expect(period.from.toISOString()).toBe('2026-07-01T00:00:00.000Z');
    expect(period.to.toISOString()).toBe('2026-07-31T23:59:59.999Z');
  });

  it('rejects malformed input', () => {
    expect(() => periodFromMonth('2026-13')).toThrow();
    expect(() => periodFromMonth('July')).toThrow();
  });
});

describe('periodFromDates', () => {
  it('includes the whole end day', () => {
    const period = periodFromDates('2026-07-01', '2026-07-15');
    expect(period.to.toISOString()).toBe('2026-07-15T23:59:59.999Z');
  });

  it('rejects an end before the start', () => {
    expect(() => periodFromDates('2026-07-15', '2026-07-01')).toThrow();
  });
});

describe('lastCompletedMonth', () => {
  it('returns the previous month', () => {
    expect(lastCompletedMonth(new Date('2026-08-08T10:00:00Z'))).toBe('2026-07');
  });

  it('rolls back across the year boundary', () => {
    expect(lastCompletedMonth(new Date('2026-01-03T10:00:00Z'))).toBe('2025-12');
  });
});

describe('formatBelegdatum', () => {
  it('is DDMM in UTC', () => {
    expect(formatBelegdatum(new Date('2026-07-30T00:46:57Z'))).toBe('3007');
  });

  it('stays on the UTC day even late in the European evening', () => {
    // The reference export dates this invoice 0907, not 1007 as Europe/Berlin would.
    expect(formatBelegdatum(new Date('2026-07-09T22:00:00Z'))).toBe('0907');
  });
});

describe('formatExtfTimestamp', () => {
  it('is YYYYMMDDHHMMSSmmm', () => {
    expect(formatExtfTimestamp(new Date('2026-08-04T00:14:50.794Z'))).toBe('20260804001450794');
  });
});

describe('formatCompactDate', () => {
  it('is YYYYMMDD', () => {
    expect(formatCompactDate(new Date('2026-07-01T00:00:00Z'))).toBe('20260701');
  });
});

describe('toExcelSerial', () => {
  it('names the calendar day regardless of the time', () => {
    // 46229 is what the reference PRAP sheet holds for 2026-07-26.
    expect(toExcelSerial(new Date('2026-07-26T08:51:00Z'))).toBe(46229);
    expect(toExcelSerial(new Date('2026-07-26T00:00:00Z'))).toBe(46229);
    expect(toExcelSerial(new Date('2026-07-15T15:49:00Z'))).toBe(46218);
    expect(toExcelSerial(new Date('2026-07-09T22:00:00Z'))).toBe(46212);
  });
});

describe('addMonths', () => {
  it('adds whole months', () => {
    expect(formatIsoDate(addMonths(new Date('2026-07-26T00:00:00Z'), 1))).toBe('2026-08-26');
    expect(formatIsoDate(addMonths(new Date('2026-07-09T00:00:00Z'), 12))).toBe('2027-07-09');
  });

  it('clamps to the last day of a shorter month', () => {
    expect(formatIsoDate(addMonths(new Date('2026-01-31T00:00:00Z'), 1))).toBe('2026-02-28');
  });
});

describe('ISO weeks', () => {
  it('labels the week the reference report uses', () => {
    expect(formatIsoWeek(new Date('2026-07-09T00:00:00Z'))).toBe('2026-W28');
    expect(formatIsoDate(isoWeekStart(new Date('2026-07-09T00:00:00Z')))).toBe('2026-07-06');
    expect(formatIsoDate(isoWeekEnd(new Date('2026-07-09T00:00:00Z')))).toBe('2026-07-12');
  });

  it('assigns the first days of January to the previous ISO year when they belong there', () => {
    expect(formatIsoWeek(new Date('2027-01-01T00:00:00Z'))).toBe('2026-W53');
  });
});
