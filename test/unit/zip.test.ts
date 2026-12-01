/**
 * The archive builder behind the export ZIP, `documents.zip` and both spreadsheets.
 */

import { describe, expect, it } from 'vitest';
import AdmZip from 'adm-zip';
import { buildZip } from '../../src/output/zip.js';

const text = (value: string) => Buffer.from(value, 'utf8');

describe('building an archive', () => {
  it('keeps the order of the entries', () => {
    const names = [
      'Stripe_PRAP_cus_x_20260701_to_20260731_.xlsx',
      'Income_By_Product_cus_x_20260701_to_20260731.xlsx',
      'EXTF_Stripe_Zahlungen_cus_x_20260701_to_20260731.csv',
      'EXTF_Stripe_Rechnungen_cus_x_20260701_to_20260731.csv',
      'documents.zip',
    ];
    const zip = buildZip(names.map((name) => ({ name, content: text(name) })));
    expect(new AdmZip(zip).getEntries().map((entry) => entry.entryName)).toEqual(names);
  });

  it('returns the content unchanged, including binary data', () => {
    const binary = Buffer.from(Array.from({ length: 4096 }, (_, index) => (index * 31) % 256));
    const zip = new AdmZip(buildZip([{ name: 'a.pdf', content: binary }, { name: 'b/c.xml', content: text('<x/>') }]));
    expect(zip.getEntry('a.pdf')!.getData().equals(binary)).toBe(true);
    expect(zip.getEntry('b/c.xml')!.getData().toString('utf8')).toBe('<x/>');
  });

  it('writes sizes into the local headers instead of trailing data descriptors', () => {
    const zip = buildZip([{ name: 'a.csv', content: text('x'.repeat(1000)) }]);
    expect(zip.readUInt32LE(0)).toBe(0x04034b50); // local file header
    expect(zip.readUInt16LE(6) & 0x0008).toBe(0); // no data descriptor
    expect(zip.readUInt16LE(8)).toBe(8); // deflated
    expect(zip.readUInt32LE(22)).toBe(1000); // uncompressed size, in the header itself
  });

  it('stamps the entries with the given time', () => {
    const modified = new Date(2026, 7, 4, 2, 14, 50);
    const entry = new AdmZip(buildZip([{ name: 'a.csv', content: text('x') }], modified)).getEntries()[0]!;
    expect(entry.header.time.getTime()).toBe(modified.getTime());
  });

  it('refuses a purely numeric name, which would move to the front', () => {
    expect(() => buildZip([{ name: 'a.csv', content: text('a') }, { name: '2026', content: text('b') }])).toThrow(
      /reordered/,
    );
  });

  it('refuses a name used twice', () => {
    expect(() =>
      buildZip([
        { name: 'a.csv', content: text('a') },
        { name: 'a.csv', content: text('b') },
      ]),
    ).toThrow(/Duplicate/);
  });
});
