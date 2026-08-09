/**
 * Orchestrates one export: fetch, map, render, pack.
 *
 * Documents are built before the booking records because the records reference document
 * GUIDs through `Beleglink`.
 */

import type Stripe from 'stripe';
import type { AccountConfig, Config } from './config/types.js';
import { buildDocuments } from './datev/bedi.js';
import { buildExtfFile } from './datev/extf-writer.js';
import type { BookingRow } from './datev/extf-writer.js';
import { mapInvoices } from './datev/rechnungen.js';
import { IGNORED_TRANSACTION_TYPES, mapBalanceTransactions } from './datev/zahlungen.js';
import { writeIncomeWorkbook } from './reports/income-by-product.js';
import { buildPrapRows, writePrapWorkbook } from './reports/prap.js';
import { fetchAll } from './stripe/fetch.js';
import type { StripeData } from './stripe/fetch.js';
import { buildManifest } from './output/manifest.js';
import type { Manifest } from './output/manifest.js';
import { buildZip } from './output/zip.js';
import type { ZipEntry } from './output/zip.js';
import { formatCompactDate, formatMonth } from './util/date.js';
import type { Period } from './util/date.js';
import type { Logger } from './util/logger.js';

export class DataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DataError';
  }
}

export interface ExportResult {
  fileName: string;
  zip: Buffer;
  manifest: Manifest;
  entries: ZipEntry[];
  warnings: string[];
}

export interface ExportInput {
  stripe: Stripe;
  account: AccountConfig;
  config: Config;
  period: Period;
  generatedAt: Date;
  toolVersion: string;
  log: Logger;
}

/** Fetches from Stripe, then builds. */
export async function runExport(input: ExportInput): Promise<ExportResult> {
  const data = await fetchAll(input.stripe, input.period, input.log);
  return buildExport({ ...input, data });
}

export interface BuildInput extends Omit<ExportInput, 'stripe'> {
  data: StripeData;
  /** Overrides the PDF download. Tests inject a stub so they need no network. */
  fetchPdf?: (url: string, apiKey: string) => Promise<Buffer>;
}

/**
 * Turns fetched Stripe data into the export archive. Pure apart from the PDF downloads,
 * which is what makes the golden test possible without a network.
 */
export async function buildExport(input: BuildInput): Promise<ExportResult> {
  const { account, config, period, generatedAt, log, data } = input;

  const currency = resolveBatchCurrency(data, log);
  const clientId = account.clientId ?? data.account.id;
  const merchantCountry = data.account.country ?? 'DE';

  const invoiceNumbers = new Map<string, string>();
  for (const [id, invoice] of data.invoicesById) {
    if (invoice.number) invoiceNumbers.set(id, invoice.number);
  }

  const bookableInvoices = data.invoices.filter(
    (invoice) => Boolean(invoice.status) && invoice.status !== 'draft',
  );

  const documents = await buildDocuments({
    invoices: bookableInvoices,
    creditNotes: data.creditNotes,
    transactions: data.balanceTransactions,
    invoicesById: data.invoicesById,
    invoiceIdByTransaction: data.invoiceIdByTransaction,
    apiKey: account.apiKey,
    datev: account.datev,
    quirks: config.quirks,
    period,
    generatedAt,
    log,
    fetchPdf: input.fetchPdf,
  });

  const payments = mapBalanceTransactions(data.balanceTransactions, {
    accounts: account.accounts,
    quirks: config.quirks,
    invoiceNumbers,
    invoiceIdByTransaction: data.invoiceIdByTransaction,
    documentGuids: documents.guidsByObjectId,
  });

  const invoices = mapInvoices(bookableInvoices, data.creditNotes, {
    accounts: account.accounts,
    quirks: config.quirks,
    merchantCountry,
    batchCurrency: currency,
    documentGuids: documents.guidsByObjectId,
    exchangeRates: collectExchangeRates(data),
    invoicesById: data.invoicesById,
  });

  const header = { datev: account.datev, period, currency, generatedAt };
  const paymentsCsv = buildExtfFile(header, payments.rows);
  const invoicesCsv = buildExtfFile(header, invoices.rows);

  const prapRows = buildPrapRows({
    invoices: bookableInvoices,
    prices: data.pricesById,
    revenueAccounts: invoices.revenueAccounts,
    accounts: account.accounts,
    period,
    quirks: config.quirks,
  });
  const prapXlsx = await writePrapWorkbook(prapRows);

  const incomeXlsx = await writeIncomeWorkbook({
    invoices: bookableInvoices,
    creditNotes: data.creditNotes,
    prices: data.pricesById,
    invoicesById: data.invoicesById,
    period,
    quirks: config.quirks,
  });

  const from = formatCompactDate(period.from);
  const to = formatCompactDate(period.to);
  const entries: ZipEntry[] = [
    { name: `Stripe_PRAP_${clientId}_${from}_to_${to}_.xlsx`, content: prapXlsx },
    { name: `Income_By_Product_${clientId}_${from}_to_${to}.xlsx`, content: incomeXlsx },
    { name: `EXTF_Stripe_Zahlungen_${clientId}_${from}_to_${to}.csv`, content: Buffer.from(paymentsCsv, 'utf8') },
    { name: `EXTF_Stripe_Rechnungen_${clientId}_${from}_to_${to}.csv`, content: Buffer.from(invoicesCsv, 'utf8') },
  ];
  if (documents.archive) entries.push({ name: 'documents.zip', content: documents.archive });

  const zip = await buildZip(entries);
  const fileName = `DATEV_Stripe_${clientId}_${crypto.randomUUID()}_${formatMonth(period.from)}.zip`;

  const warnings = [...documents.warnings, ...payments.warnings, ...invoices.warnings];

  const manifest = buildManifest({
    account: account.name,
    stripeAccountId: data.account.id,
    clientId,
    period: { from, to },
    profile: config.profile,
    currency,
    generatedAt,
    counts: {
      balanceTransactions: data.balanceTransactions.length,
      skippedTransactions: data.balanceTransactions.filter((transaction) =>
        IGNORED_TRANSACTION_TYPES.has(transaction.type),
      ).length,
      paymentRows: payments.rows.length,
      invoiceRows: invoices.rows.length,
      documents: documents.documents.length,
    },
    totals: {
      payments: sumUmsatz(payments.rows),
      invoices: sumUmsatz(invoices.rows),
    },
    warnings,
    entries,
    zip,
    toolVersion: input.toolVersion,
  });

  return { fileName, zip, manifest, entries, warnings };
}

/**
 * A DATEV batch holds exactly one currency.
 *
 * Stripe reports every balance transaction in its settlement currency, so a merchant with
 * a single balance always yields one. Multiple settlement currencies would need one batch
 * each; that is not implemented and failing here is safer than silently mixing them.
 */
function resolveBatchCurrency(data: StripeData, log: Logger): string {
  const currencies = new Set(data.balanceTransactions.map((transaction) => transaction.currency));
  if (currencies.size <= 1) {
    const currency = [...currencies][0] ?? data.account.default_currency ?? 'eur';
    log.debug('Batch currency resolved', { currency });
    return currency;
  }
  throw new DataError(
    `Balance transactions span multiple settlement currencies (${[...currencies].join(', ')}). ` +
      'A DATEV batch holds one currency; export each currency separately or consolidate the ' +
      'Stripe balance first.',
  );
}

/**
 * Exchange rates per invoice, taken from the balance transaction that settled it. Stripe
 * records the rate it applied, which is the rate that actually moved the money.
 */
function collectExchangeRates(data: StripeData): Map<string, number> {
  const rates = new Map<string, number>();
  for (const transaction of data.balanceTransactions) {
    const invoiceId = data.invoiceIdByTransaction.get(transaction.id);
    if (invoiceId && transaction.exchange_rate) rates.set(invoiceId, transaction.exchange_rate);
  }
  return rates;
}

function sumUmsatz(rows: BookingRow[]): number {
  const total = rows.reduce((sum, row) => {
    const raw = row.Umsatz?.replace(',', '.') ?? '0';
    const value = Number.parseFloat(raw);
    if (!Number.isFinite(value)) return sum;
    return sum + (row['Soll-/Haben-Kennzeichen'] === 'H' ? -value : value);
  }, 0);
  return Math.round(total * 100) / 100;
}
