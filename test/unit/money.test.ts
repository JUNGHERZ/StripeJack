import { describe, expect, it } from 'vitest';
import {
  currencyDecimals,
  formatDecimal5,
  formatDeferral,
  formatKurs,
  formatUmsatz,
  formatUmsatzMajor,
  round,
  toMajorUnits,
} from '../../src/util/money.js';

describe('formatUmsatz', () => {
  it('writes German decimals with two places', () => {
    expect(formatUmsatz(17731, 'eur')).toBe('177,31');
    expect(formatUmsatz(0, 'eur')).toBe('0,00');
    expect(formatUmsatz(100000, 'eur')).toBe('1000,00');
  });

  it('drops the sign — direction belongs in the Soll/Haben marker', () => {
    expect(formatUmsatz(-17518, 'eur')).toBe('175,18');
  });

  it('respects currencies without decimal digits', () => {
    expect(formatUmsatz(1500, 'jpy')).toBe('1500,00');
    expect(currencyDecimals('jpy')).toBe(0);
    expect(currencyDecimals('kwd')).toBe(3);
    expect(toMajorUnits(1500, 'jpy')).toBe(1500);
    expect(toMajorUnits(1500, 'kwd')).toBe(1.5);
  });
});

describe('formatUmsatzMajor', () => {
  it('formats an amount already in major units', () => {
    expect(formatUmsatzMajor(177.3)).toBe('177,30');
    expect(formatUmsatzMajor(-42)).toBe('42,00');
  });
});

describe('formatKurs', () => {
  it('uses up to six decimals without trailing zeros', () => {
    expect(formatKurs(1.1)).toBe('1,1');
    expect(formatKurs(0.923456)).toBe('0,923456');
    expect(formatKurs(1)).toBe('1');
  });
});

describe('formatDecimal5', () => {
  it('matches the PRAP sheet formatting', () => {
    // Values taken from the reference export.
    expect(formatDecimal5(149)).toBe('149');
    expect(formatDecimal5(128.44828)).toBe('128,44828');
    expect(formatDecimal5(20.55172)).toBe('20,55172');
  });
});

describe('formatDeferral', () => {
  it('always writes five decimals', () => {
    // The reference sheet shows 83,79310 in a month column while the same amount appears
    // as 83,7931 would never occur — a deferred amount keeps its fifth place.
    expect(formatDeferral(83.7931)).toBe('83,79310');
    expect(formatDeferral(70.1949)).toBe('70,19490');
    expect(formatDeferral(6.2069)).toBe('6,20690');
  });

  it('keeps the decimals on a whole amount, unlike the Netto column', () => {
    // Both appear in one row of the reference sheet: Netto "29" next to a month of
    // "29,00000".
    expect(formatDeferral(29)).toBe('29,00000');
    expect(formatDeferral(0)).toBe('0,00000');
    expect(formatDecimal5(29)).toBe('29');
  });
});

describe('round', () => {
  it('rounds half away from zero without float drift', () => {
    expect(round(2.675, 2)).toBe(2.68);
    expect(round(-2.675, 2)).toBe(-2.68);
    expect(round(5.137931034, 5)).toBe(5.13793);
  });
});
