/**
 * The PRAP report — "passive Rechnungsabgrenzung", deferred revenue.
 *
 * A subscription invoiced on the 26th of July for a month of service earns only a few
 * days of that revenue in July; the rest belongs to August. This sheet splits every
 * recurring invoice across the months it covers so the deferral can be booked.
 *
 * The split uses commercial 30-day months (the 30E/360 convention common in German
 * accounting) rather than calendar days, which is what the reference export does: a
 * one-month period always spans 29 chargeable days, the daily rate is rounded to five
 * decimals, and each month is that rate times its day count.
 */

import ExcelJS from 'exceljs';
import type Stripe from 'stripe';
import type { RevenueAccount } from '../datev/accounts.js';
import type { AccountsConfig, QuirkFlags } from '../config/types.js';
import { addMonths, fromUnix, toExcelSerial } from '../util/date.js';
import type { Period } from '../util/date.js';
import { formatDecimal5, formatDeferral, round, toMajorUnits } from '../util/money.js';
import { readInvoiceLines } from './lines.js';

export interface PrapRow {
  invoiceNumber: string;
  status: string;
  revenueAccount: string;
  debitorAccount: string;
  kost1: string;
  kost2: string;
  invoiceDate: Date;
  startDate: Date;
  endDate: Date;
  /** Term in whole months. */
  termMonths: number;
  /** Net amount in major units. */
  net: number;
  /** Portion not earned in the export period — the amount to defer. */
  remainder: number;
  /** Allocation per month, keyed by `MM.YYYY`. */
  byMonth: Map<string, number>;
}

export interface PrapInput {
  invoices: Stripe.Invoice[];
  prices: Map<string, Stripe.Price>;
  revenueAccounts: Map<string, RevenueAccount>;
  accounts: AccountsConfig;
  period: Period;
  quirks: QuirkFlags;
}

export function buildPrapRows(input: PrapInput): PrapRow[] {
  const rows: PrapRow[] = [];

  for (const invoice of input.invoices) {
    if (!invoice.id) continue;
    // A voided invoice is booked and reversed in the batch, but it earns nothing, so there
    // is no revenue to spread across the months it would have covered.
    if (invoice.status === 'void') continue;

    const lines = readInvoiceLines(invoice, input.prices).filter(
      (line) => line.intervalMonths !== null && line.netAmount !== 0,
    );
    if (lines.length === 0) continue;

    // All recurring lines of one invoice share its billing cycle; the longest term wins
    // if they somehow differ.
    const termMonths = Math.max(...lines.map((line) => line.intervalMonths ?? 1));
    const net = lines.reduce((sum, line) => sum + toMajorUnits(line.netAmount, line.currency), 0);

    const startDate = fromUnix(invoice.created);
    const endDate = addMonths(startDate, termMonths);
    let allocation = allocate(net, startDate, endDate, termMonths);

    // Everything the invoice has earned by the end of the exported period. For a single
    // month that is one figure; over a longer range the earlier months add up.
    const lastMonth = formatSheetMonth(input.period.to);
    let earnedInPeriod = 0;
    for (const [month, value] of allocation) {
      if (compareSheetMonths(month, lastMonth) <= 0) earnedInPeriod = round(earnedInPeriod + value, 5);
    }

    // C13: once the term ends inside the exported period the deferral has fully unwound,
    // and the reference sheet stops showing the monthly split. What is left is a single
    // figure in the invoice month — the amount that had to be carried forward back then.
    // The months it was carried into are no longer shown, which is why this is not the
    // default: a year-to-date sheet then says nothing about when the revenue was earned.
    if (input.quirks.collapseClosedDeferrals && endDate.getTime() <= input.period.to.getTime()) {
      const entries = [...allocation];
      const deferred = entries
        .slice(1)
        .reduce((sum, [, value]) => round(sum + value, 5), 0);
      allocation = new Map(entries.length > 0 ? [[entries[0]![0], deferred]] : []);
      earnedInPeriod = net;
    }

    rows.push({
      invoiceNumber: invoice.number ?? invoice.id,
      status: invoice.status ?? 'unknown',
      revenueAccount: input.revenueAccounts.get(invoice.id)?.account ?? input.accounts.erloesRegel,
      debitorAccount: input.accounts.debitor,
      kost1: '',
      kost2: '',
      invoiceDate: startDate,
      startDate,
      endDate,
      termMonths,
      net,
      // Rounding the daily rate can push the allocation a hundredth of a cent past the net
      // amount in the final month; a negative remainder would only be noise.
      remainder: Math.max(0, round(net - earnedInPeriod, 5)),
      byMonth: allocation,
    });
  }

  return rows;
}

/**
 * Splits `net` across the months the term covers.
 *
 * Months in the middle of a term count 30 days, the last one `endDay - 1`. The first is the
 * exception: it contributes the days actually left in that calendar month, capped at 30. For
 * every month but February the cap makes that `30 - startDay`, which is why the difference
 * only surfaces on an invoice dated in February — a term starting 25 February spans 27 days,
 * not 29, and the daily rate changes with it.
 */
export function allocate(
  net: number,
  start: Date,
  end: Date,
  termMonths: number,
): Map<string, number> {
  const startDay = start.getUTCDate();
  const endDay = end.getUTCDate();
  const firstMonthDays = Math.max(0, Math.min(daysInMonth(start), 30) - startDay);
  const totalDays = firstMonthDays + 30 * Math.max(0, termMonths - 1) + (endDay - 1);
  const dailyRate = round(net / totalDays, 5);

  const allocation = new Map<string, number>();

  for (let index = 0; index <= termMonths; index++) {
    const month = addMonths(new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1)), index);
    const key = formatSheetMonth(month);

    let days: number;
    if (index === 0) days = firstMonthDays;
    else if (index === termMonths) days = endDay - 1;
    else days = 30;

    // An invoice dated on the 30th earns nothing in its own month, but that month is still
    // part of the term and is listed with a zero. A trailing month that contributes nothing
    // — an invoice dated on the 1st, whose term ends on the 1st — is not part of it.
    if (index > 0 && days <= 0) continue;
    allocation.set(key, round(dailyRate * days, 5));
  }

  return allocation;
}

/** Calendar length of the month a date falls in. */
function daysInMonth(date: Date): number {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
}

/** Month heading used by the sheet: `MM.YYYY`. */
export function formatSheetMonth(date: Date): string {
  return `${String(date.getUTCMonth() + 1).padStart(2, '0')}.${date.getUTCFullYear()}`;
}

/** Renders the rows into an XLSX workbook. */
export async function writePrapWorkbook(rows: PrapRow[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Sheet1');

  // Month columns are the union of all rows, in chronological order.
  const months = [...new Set(rows.flatMap((row) => [...row.byMonth.keys()]))].sort(compareSheetMonths);

  sheet.addRow([
    'Rechnungsnummer',
    'Rechnungsstatus',
    'Erlöskonto',
    'Debitorkonto',
    'KOST1',
    'KOST2',
    'Rechnungsdatum',
    'Startdatum',
    'Enddatum',
    'Laufzeit',
    'Netto',
    'Rest',
    ...months,
  ]);

  for (const row of rows) {
    sheet.addRow([
      row.invoiceNumber,
      row.status,
      row.revenueAccount,
      row.debitorAccount,
      row.kost1,
      row.kost2,
      toExcelSerial(row.invoiceDate),
      toExcelSerial(row.startDate),
      toExcelSerial(row.endDate),
      row.termMonths,
      // Amounts are written as German-formatted text, matching the reference export —
      // the sheet is read by people, not by a formula.
      formatDecimal5(row.net),
      // A remainder of nothing is written as a plain zero, not as 0,00000 — the same filler
      // the months outside the term get.
      row.remainder > 0 ? formatDeferral(row.remainder) : '0',
      ...months.map((month) => {
        const value = row.byMonth.get(month);
        return value === undefined ? '0' : formatDeferral(value);
      }),
    ]);
  }

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function compareSheetMonths(a: string, b: string): number {
  const [monthA, yearA] = a.split('.');
  const [monthB, yearB] = b.split('.');
  return `${yearA}${monthA}`.localeCompare(`${yearB}${monthB}`);
}
