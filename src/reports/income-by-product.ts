/**
 * The "Income by Product" report — net revenue per product, aggregated four ways.
 *
 * Amounts are net and dated by invoice, not by payment, so the sheet matches the revenue
 * bookings rather than the cash flow. Credit notes are subtracted so the figures reflect
 * what was actually earned.
 */

import ExcelJS from 'exceljs';
import type Stripe from 'stripe';
import type { QuirkFlags } from '../config/types.js';
import {
  formatIsoDate,
  formatIsoWeek,
  formatMonth,
  formatYear,
  fromUnix,
  isoWeekEnd,
  isoWeekStart,
} from '../util/date.js';
import type { Period } from '../util/date.js';
import { round, toMajorUnits } from '../util/money.js';
import { netAmountOf, readInvoiceLines } from './lines.js';

interface Entry {
  date: Date;
  productName: string;
  productId: string;
  currency: string;
  amount: number;
}

export interface IncomeInput {
  invoices: Stripe.Invoice[];
  creditNotes: Stripe.CreditNote[];
  prices: Map<string, Stripe.Price>;
  invoicesById: Map<string, Stripe.Invoice>;
  period: Period;
  quirks: QuirkFlags;
}

export async function writeIncomeWorkbook(input: IncomeInput): Promise<Buffer> {
  const entries = collectEntries(input);
  const labels = input.quirks.incomeGroupsByProductId ? collectProductLabels(entries) : null;
  const groupBy = (rows: Entry[], keyOf: (entry: Entry) => string): Map<string, ProductTotal[]> =>
    groupEntries(rows, keyOf, labels);

  const workbook = new ExcelJS.Workbook();

  const summary = workbook.addWorksheet('Summary');
  summary.addRow(['Export Period Start', formatIsoDate(input.period.from)]);
  summary.addRow(['Export Period End', formatIsoDate(input.period.to)]);
  summary.addRow([]);
  summary.addRow(['Product Name', 'Product ID', 'Currency', 'Amount']);

  const totals = groupBy(entries, () => '');
  let grandTotal = 0;
  let currency = 'EUR';
  for (const group of totals.values()) {
    for (const product of group) {
      summary.addRow([product.productName, product.productId, product.currency, product.amount]);
      grandTotal = round(grandTotal + product.amount, 2);
      currency = product.currency;
    }
  }
  summary.addRow([]);
  summary.addRow(['Total', '', currency, grandTotal]);

  const weekly = workbook.addWorksheet('Weekly');
  weekly.addRow(['Week', 'Week Start', 'Week End', 'Product Name', 'Product ID', 'Currency', 'Amount']);
  for (const [key, products] of groupBy(entries, (entry) => formatIsoWeek(entry.date))) {
    for (const product of products) {
      const anyDate = product.sampleDate;
      weekly.addRow([
        key,
        formatIsoDate(isoWeekStart(anyDate)),
        formatIsoDate(isoWeekEnd(anyDate)),
        product.productName,
        product.productId,
        product.currency,
        product.amount,
      ]);
    }
  }

  const monthly = workbook.addWorksheet('Monthly');
  monthly.addRow(['Month', 'Product Name', 'Product ID', 'Currency', 'Amount']);
  for (const [key, products] of groupBy(entries, (entry) => formatMonth(entry.date))) {
    for (const product of products) {
      monthly.addRow([key, product.productName, product.productId, product.currency, product.amount]);
    }
  }

  const yearly = workbook.addWorksheet('Yearly');
  yearly.addRow(['Year', 'Product Name', 'Product ID', 'Currency', 'Amount']);
  for (const [key, products] of groupBy(entries, (entry) => formatYear(entry.date))) {
    for (const product of products) {
      yearly.addRow([key, product.productName, product.productId, product.currency, product.amount]);
    }
  }

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function collectEntries(input: IncomeInput): Entry[] {
  const entries: Entry[] = [];

  for (const invoice of input.invoices) {
    // A voided invoice is booked and reversed in the batch; it never earned anything.
    if (invoice.status === 'void') continue;
    // C8: an invoice that is finalised but still open has earned its revenue under accrual
    // accounting, and it appears in the booking batch and the deferral sheet either way.
    // Some tools count cash instead and leave it out here.
    if (input.quirks.incomePaidInvoicesOnly && invoice.status !== 'paid') continue;
    const date = fromUnix(invoice.created);
    for (const line of readInvoiceLines(invoice, input.prices)) {
      if (line.netAmount === 0) continue;
      entries.push({
        date,
        productName: line.description,
        productId: line.productId ?? '',
        currency: line.currency.toUpperCase(),
        amount: toMajorUnits(line.netAmount, line.currency),
      });
    }
  }

  // Credit notes reduce the revenue of the product they refund.
  for (const note of input.creditNotes) {
    const date = fromUnix(note.created);
    for (const line of note.lines?.data ?? []) {
      const amount = netAmountOf(line.amount ?? 0, line.taxes);
      if (amount === 0) continue;
      entries.push({
        date,
        productName: line.description ?? '(credit note)',
        productId: '',
        currency: note.currency.toUpperCase(),
        amount: -toMajorUnits(amount, note.currency),
      });
    }
  }

  // C14: a refund and a downgrade both reduce what was earned. Counting only the positive
  // side reports more income than the invoices and the booking batch do.
  return input.quirks.incomeIgnoresCredits ? entries.filter((entry) => entry.amount > 0) : entries;
}

interface ProductTotal {
  productName: string;
  productId: string;
  currency: string;
  amount: number;
  /** Any date within the group, used to label the week bounds. */
  sampleDate: Date;
}

/**
 * The C7 label table: one description per product, the first one the entries offer.
 *
 * It has to be built across all entries rather than per time bucket, because the same
 * product must read the same in every sheet — a week whose only line is the yearly plan
 * still shows the label chosen globally.
 */
function collectProductLabels(entries: Entry[]): Map<string, string> {
  const labels = new Map<string, string>();
  for (const entry of entries) {
    const key = productKeyOf(entry, true);
    if (!labels.has(key)) labels.set(key, entry.productName);
  }
  return labels;
}

/**
 * The line description carries the price ("… at €90.00 / month"), so keeping it in the key
 * holds price variants of one product apart. C7 collapses them into one row per product id
 * — right as a total, misleading as a label.
 */
function productKeyOf(entry: Entry, byProductIdOnly: boolean): string {
  return byProductIdOnly
    ? `${entry.productId}\0${entry.currency}`
    : `${entry.productName}\0${entry.productId}\0${entry.currency}`;
}

/**
 * Groups entries by a time bucket, then by product within each bucket. Buckets and
 * products keep insertion order, which follows the invoice order — stable across runs.
 *
 * Passing a label table switches grouping to product id alone (C7); `null` keeps price
 * variants apart, each under its own description.
 */
function groupEntries(
  entries: Entry[],
  keyOf: (entry: Entry) => string,
  labels: Map<string, string> | null,
): Map<string, ProductTotal[]> {
  const buckets = new Map<string, Map<string, ProductTotal>>();

  for (const entry of entries) {
    const bucketKey = keyOf(entry);
    let bucket = buckets.get(bucketKey);
    if (!bucket) {
      bucket = new Map();
      buckets.set(bucketKey, bucket);
    }
    const productKey = productKeyOf(entry, labels !== null);
    const existing = bucket.get(productKey);
    if (existing) {
      existing.amount = round(existing.amount + entry.amount, 2);
    } else {
      bucket.set(productKey, {
        productName: labels?.get(productKey) ?? entry.productName,
        productId: entry.productId,
        currency: entry.currency,
        amount: round(entry.amount, 2),
        sampleDate: entry.date,
      });
    }
  }

  const sortedKeys = [...buckets.keys()].sort();
  return new Map(
    sortedKeys.map((key) => [key, [...buckets.get(key)!.values()].sort(byProductName)]),
  );
}

/**
 * Case- and accent-insensitive, so `(at €65.00 …)` precedes `(Sponsored) …` and `Ärzte`
 * sorts with `A`. The product id breaks a tie between two products of the same name.
 */
const NAME_ORDER = new Intl.Collator('de', { sensitivity: 'base' });

function byProductName(a: ProductTotal, b: ProductTotal): number {
  return NAME_ORDER.compare(a.productName, b.productName) || a.productId.localeCompare(b.productId);
}
