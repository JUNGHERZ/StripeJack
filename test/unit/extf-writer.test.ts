import { describe, expect, it } from 'vitest';
import { buildColumnHeader, buildHeader, buildRow } from '../../src/datev/extf-writer.js';
import { EXTF_COLUMNS } from '../../src/datev/extf-columns.js';
import { periodFromMonth } from '../../src/util/date.js';
import { buchungstext, sanitize, truncate } from '../../src/util/text.js';

const DATEV = {
  berater: '1234567',
  mandant: '54321',
  sachkontenlaenge: 4,
  wirtschaftsjahrBeginn: '0101',
  skr: '04',
  bezeichnung: 'StripeJack Stripe to DATEV',
  diktat: 'SJ',
  anwendung: 'StripeJack',
  bediMandant: 'StripeJack',
};

describe('header', () => {
  it('has the 31 fields of format 700 version 12', () => {
    const header = buildHeader({
      datev: DATEV,
      period: periodFromMonth('2026-07'),
      currency: 'eur',
      generatedAt: new Date('2026-08-04T00:14:50.794Z'),
    });
    expect(header.split(';')).toHaveLength(31);
    expect(header).toBe(
      '"EXTF";700;21;"Buchungsstapel";12;20260804001450794;;"";"";"";1234567;54321;20260101;4;20260701;20260731;' +
        '"StripeJack Stripe to DATEV";"SJ";1;0;0;"EUR";;"";;;"04";;;"";"StripeJack"',
    );
  });

  it('takes a full fiscal-year date verbatim instead of pairing it with the period', () => {
    const header = buildHeader({
      datev: { ...DATEV, wirtschaftsjahrBeginn: '20250101' },
      period: periodFromMonth('2026-07'),
      currency: 'eur',
      generatedAt: new Date('2026-08-04T00:14:50.794Z'),
    });
    expect(header.split(';')[12]).toBe('20250101');
  });
});

describe('column header', () => {
  it('lists all 124 columns', () => {
    expect(buildColumnHeader().split(';')).toHaveLength(124);
    expect(EXTF_COLUMNS[0]).toBe('Umsatz');
    expect(EXTF_COLUMNS[6]).toBe('Konto');
  });
});

describe('records', () => {
  it('leaves numeric columns bare and quotes text columns, even when empty', () => {
    const row = buildRow({ Umsatz: '175,18', 'Soll-/Haben-Kennzeichen': 'S', Konto: '1461' });
    const fields = row.split(';');
    expect(fields[0]).toBe('175,18'); // Umsatz — numeric
    expect(fields[1]).toBe('"S"'); // Soll/Haben — text
    expect(fields[2]).toBe('""'); // WKZ Umsatz — text, empty
    expect(fields[3]).toBe(''); // Kurs — numeric, empty
    expect(fields[6]).toBe('1461'); // Konto — numeric
  });

  it('doubles embedded quotes, as Beleglink requires', () => {
    const row = buildRow({ Beleglink: 'BEDI "2ace8622-36a3-411a-a5d8-64cfce94285f"' });
    expect(row).toContain('"BEDI ""2ace8622-36a3-411a-a5d8-64cfce94285f"""');
  });

  it('produces one field per column', () => {
    expect(buildRow({}).split(';')).toHaveLength(124);
  });
});

describe('text handling', () => {
  it('cuts booking texts at 60 characters', () => {
    // The reference export contains exactly this truncation.
    const text = buchungstext('R.Nr. RE2026XX-0109 - DE - Musterhaus & Kollegen - StBG PartG mbB');
    expect(text).toBe('R.Nr. RE2026XX-0109 - DE - Musterhaus & Kollegen - StBG Part');
    expect(text).toHaveLength(60);
  });

  it('leaves shorter texts alone', () => {
    expect(buchungstext('Auszahlung (STRIPE PAYOUT)')).toBe('Auszahlung (STRIPE PAYOUT)');
    expect(truncate('abc', 10)).toBe('abc');
  });

  it('turns control characters into spaces but leaves the spacing alone', () => {
    // A run of spaces can be part of a customer name, and the reference export keeps it.
    expect(sanitize('Meier\nGmbH\t  & Co')).toBe('Meier GmbH   & Co');
    expect(sanitize('  Meier GmbH  ')).toBe('Meier GmbH');
  });

  it('keeps semicolons and quotes, which the writer handles', () => {
    expect(sanitize('A; B "C"')).toBe('A; B "C"');
    expect(buildRow({ Buchungstext: 'A; B "C"' })).toContain('"A; B ""C"""');
  });
});
