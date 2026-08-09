import { describe, expect, it } from 'vitest';
import {
  currencyDecimals,
  formatDecimal5,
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

  it('pads a short fraction to five places instead of trimming it', () => {
    // 83.7931 is written as 83,79310 in the reference sheet — only an all-zero fraction
    // disappears, never a single trailing digit.
    expect(formatDecimal5(83.7931)).toBe('83,79310');
    expect(formatDecimal5(70.1949)).toBe('70,19490');
    expect(formatDecimal5(6.2069)).toBe('6,20690');
    expect(formatDecimal5(0)).toBe('0');
    expect(formatDecimal5(90)).toBe('90');
  });
});

describe('round', () => {
  it('rounds half away from zero without float drift', () => {
    expect(round(2.675, 2)).toBe(2.68);
    expect(round(-2.675, 2)).toBe(-2.68);
    expect(round(5.137931034, 5)).toBe(5.13793);
  });
});
