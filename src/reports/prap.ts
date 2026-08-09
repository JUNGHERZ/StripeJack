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
import type { AccountsConfig } from '../config/types.js';
import { addMonths, fromUnix, toExcelSerial } from '../util/date.js';
import type { Period } from '../util/date.js';
import { formatDecimal5, round, toMajorUnits } from '../util/money.js';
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
}

export function buildPrapRows(input: PrapInput): PrapRow[] {
  const rows: PrapRow[] = [];

  for (const invoice of input.invoices) {
    if (!invoice.id) continue;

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
    const allocation = allocate(net, startDate, endDate, termMonths);

    const exportMonth = formatSheetMonth(input.period.from);
    const earnedInPeriod = allocation.get(exportMonth) ?? 0;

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
      remainder: round(net - earnedInPeriod, 5),
      byMonth: allocation,
    });
  }

  return rows;
}

/**
 * Splits `net` across the months the term covers.
 *
 * Day counts follow 30-day months: the first month contributes `30 - startDay` days, the
 * last one `endDay - 1`, and any month in between a full 30. Because start and end fall on
 * the same day of month, a term of n months always totals `30n - 1` days.
 */
export function allocate(
  net: number,
  start: Date,
  end: Date,
  termMonths: number,
): Map<string, number> {
  const totalDays = 30 * termMonths - 1;
  const dailyRate = round(net / totalDays, 5);

  const allocation = new Map<string, number>();
  const startDay = start.getUTCDate();
  const endDay = end.getUTCDate();

  for (let index = 0; index <= termMonths; index++) {
    const month = addMonths(new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1)), index);
    const key = formatSheetMonth(month);

    let days: number;
    if (index === 0) days = 30 - startDay;
    else if (index === termMonths) days = endDay - 1;
    else days = 30;

    if (days <= 0) continue;
    allocation.set(key, round(dailyRate * days, 5));
  }

  return allocation;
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
      formatDecimal5(row.remainder),
      // Months outside this invoice's term carry a zero rather than an empty cell, so a
      // column can be summed without special-casing gaps.
      ...months.map((month) => formatDecimal5(row.byMonth.get(month) ?? 0)),
    ]);
  }

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function compareSheetMonths(a: string, b: string): number {
  const [monthA, yearA] = a.split('.');
  const [monthB, yearB] = b.split('.');
  return `${yearA}${monthA}`.localeCompare(`${yearB}${monthB}`);
}
