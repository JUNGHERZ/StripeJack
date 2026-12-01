/**
 * Aggregation rules of the "Income by Product" report, and the two compatibility switches
 * that change them.
 */

import { describe, expect, it } from 'vitest';
import type Stripe from 'stripe';
import { readXlsxValues, type CellValue } from '../../src/output/xlsx.js';
import { writeIncomeWorkbook } from '../../src/reports/income-by-product.js';
import { quirksFor } from '../../src/config/profiles.js';
import type { ExportProfile } from '../../src/config/types.js';

const PERIOD = {
  from: new Date(Date.UTC(2026, 6, 1)),
  to: new Date(Date.UTC(2026, 6, 31)),
};

/**
 * One product sold at three different prices, plus an invoice that was finalised but never
 * paid — the two cases C7 and C8 turn on.
 */
function invoice(options: {
  id: string;
  day: number;
  description: string;
  amount: number;
  status: Stripe.Invoice.Status;
}): Stripe.Invoice {
  return {
    id: options.id,
    object: 'invoice',
    status: options.status,
    currency: 'eur',
    created: Date.UTC(2026, 6, options.day) / 1000,
    lines: {
      object: 'list',
      data: [
        {
          object: 'line_item',
          description: options.description,
          amount: options.amount,
          currency: 'eur',
          taxes: [],
          pricing: { price_details: { product: 'prod_premium', price: 'price_x' } },
        } as unknown as Stripe.InvoiceLineItem,
      ],
      has_more: false,
      url: '',
    },
  } as unknown as Stripe.Invoice;
}

const INVOICES = [
  invoice({ id: 'in_4', day: 28, description: 'Premium (at €90.00 / month)', amount: 9000, status: 'paid' }),
  invoice({ id: 'in_3', day: 25, description: 'Premium (at €55.00 / month)', amount: 5500, status: 'open' }),
  invoice({ id: 'in_2', day: 22, description: 'Premium (at €65.00 / month)', amount: 6500, status: 'paid' }),
  invoice({ id: 'in_1', day: 1, description: 'Premium (at €840.00 / year)', amount: 84000, status: 'paid' }),
];

type Workbook = Map<string, CellValue[][]>;

function build(profile: ExportProfile): Workbook {
  return readXlsxValues(
    writeIncomeWorkbook({
      invoices: INVOICES,
      creditNotes: [],
      prices: new Map(),
      invoicesById: new Map(),
      period: PERIOD,
      quirks: quirksFor(profile),
    }),
  );
}

/**
 * `[name, amount]` of every data row in a sheet, skipping the heading. Only numeric amount
 * cells count: the column is summed in a spreadsheet, so text there would be a defect.
 */
function rows(workbook: Workbook, sheet: string, nameColumn: number, amountColumn: number) {
  const out: [string, number][] = [];
  for (const row of (workbook.get(sheet) ?? []).slice(1)) {
    const name = row[nameColumn - 1];
    const amount = row[amountColumn - 1];
    if (typeof name === 'string' && typeof amount === 'number') out.push([name, amount]);
  }
  return out;
}

describe('strict aggregation', () => {
  it('keeps price variants apart and counts unpaid invoices', () => {
    const workbook = build('strict');
    // Sorted by description rather than by invoice order, so the same product reads the
    // same way from one month to the next.
    expect(rows(workbook, 'Monthly', 2, 5)).toEqual([
      ['Premium (at €55.00 / month)', 55],
      ['Premium (at €65.00 / month)', 65],
      ['Premium (at €840.00 / year)', 840],
      ['Premium (at €90.00 / month)', 90],
    ]);
  });

  it('ignores a voided invoice', () => {
    const voided = invoice({
      id: 'in_void',
      day: 20,
      description: 'Premium (at €90.00 / month)',
      amount: 9000,
      status: 'void',
    });
    const workbook = readXlsxValues(
      writeIncomeWorkbook({
        invoices: [voided],
        creditNotes: [],
        prices: new Map(),
        invoicesById: new Map(),
        period: PERIOD,
        quirks: quirksFor('strict'),
      }),
    );
    expect(rows(workbook, 'Monthly', 2, 5)).toEqual([]);
  });
});

describe('compat aggregation', () => {
  it('collapses the product into one row and drops the unpaid invoice', () => {
    const workbook = build('compat');
    // 90 + 65 + 840; the open invoice over 55 is left out.
    expect(rows(workbook, 'Monthly', 2, 5)).toEqual([['Premium (at €90.00 / month)', 995]]);
  });

  it('labels every time bucket with the same description', () => {
    const workbook = build('compat');
    // The first week holds only the yearly plan, yet it carries the label chosen across
    // all entries — picking a label per bucket would show the yearly description here.
    const weekly = rows(workbook, 'Weekly', 4, 7);
    expect(weekly.map(([name]) => name)).toEqual(
      Array.from({ length: weekly.length }, () => 'Premium (at €90.00 / month)'),
    );
    expect(weekly.map(([, amount]) => amount)).toEqual([840, 65, 90]);
  });
});
