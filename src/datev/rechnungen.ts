/**
 * Maps Stripe invoices and credit notes to DATEV booking records — the "Rechnungen" batch.
 *
 * An invoice is posted gross against the customer's receivable account; the tax split is
 * left to the revenue account's automation (`Automatikkonto`), which is how DATEV expects
 * it. A credit note reverses the same account pair rather than swapping the accounts, so
 * that automation keeps working.
 */

import type Stripe from 'stripe';
import type { AccountsConfig, QuirkFlags } from '../config/types.js';
import { formatBelegdatum, fromUnix } from '../util/date.js';
import { formatKurs, formatUmsatz, formatUmsatzMajor, toMajorUnits } from '../util/money.js';
import { BELEGFELD1_MAX, buchungstext, sanitize, truncate } from '../util/text.js';
import type { RevenueAccount } from './accounts.js';
import { needsReview, resolveCustomerCountry, selectRevenueAccount } from './accounts.js';
import type { BookingRow } from './extf-writer.js';

export interface RechnungenContext {
  accounts: AccountsConfig;
  quirks: QuirkFlags;
  /** ISO country of the merchant, from `account.country`. */
  merchantCountry: string;
  /** Currency of the batch; invoices in another currency get conversion fields. */
  batchCurrency: string;
  /** BEDI document GUID per invoice or credit note id. */
  documentGuids: Map<string, string>;
  /** Exchange rate to the batch currency per invoice id, taken from the settling payment. */
  exchangeRates: Map<string, number>;
  invoicesById: Map<string, Stripe.Invoice>;
}

export interface MappedInvoices {
  rows: BookingRow[];
  warnings: string[];
  /** Chosen revenue account per invoice id, reused by the PRAP report. */
  revenueAccounts: Map<string, RevenueAccount>;
}

/**
 * Invoice statuses that represent a finalised document.
 *
 * A draft carries no legal number and is not booked. A voided invoice is: finalising it
 * consumed a number, and the sequence has to stay gapless, so the invoice is booked and
 * immediately reversed. Only the reversal makes the receivable disappear again.
 */
const BOOKABLE_STATUSES: ReadonlySet<Stripe.Invoice.Status> = new Set([
  'open',
  'paid',
  'uncollectible',
  'void',
]);

export function mapInvoices(
  invoices: Stripe.Invoice[],
  creditNotes: Stripe.CreditNote[],
  context: RechnungenContext,
): MappedInvoices {
  const rows: BookingRow[] = [];
  const warnings: string[] = [];
  const revenueAccounts = new Map<string, RevenueAccount>();

  for (const invoice of invoices) {
    if (!invoice.status || !BOOKABLE_STATUSES.has(invoice.status)) continue;
    const mapped = mapInvoice(invoice, context);
    if (mapped.row) rows.push(mapped.row);
    warnings.push(...mapped.warnings);
    if (invoice.id && mapped.revenue) revenueAccounts.set(invoice.id, mapped.revenue);

    // The reversal follows its invoice directly rather than sorting by date, so the two
    // rows stay together in the batch.
    if (invoice.status === 'void' && mapped.row) {
      rows.push(voidReversal(invoice, mapped.row, context));
      warnings.push(
        `Invoice ${invoice.number ?? invoice.id} was voided — booked and reversed to keep the number sequence gapless.`,
      );
    }
  }

  // C16: a credit note reduces a receivable that the batch has already booked. Without it
  // the debtor keeps an open item that no payment will ever clear.
  for (const note of context.quirks.omitCreditNotes ? [] : creditNotes) {
    const mapped = mapCreditNote(note, context, revenueAccounts);
    if (mapped.row) rows.push(mapped.row);
    warnings.push(...mapped.warnings);
  }

  return { rows, warnings, revenueAccounts };
}

function mapInvoice(
  invoice: Stripe.Invoice,
  context: RechnungenContext,
): { row: BookingRow | null; warnings: string[]; revenue: RevenueAccount | null } {
  const warnings: string[] = [];
  const country = resolveCustomerCountry(invoice);

  const revenue = selectRevenueAccount({
    invoice,
    merchantCountry: context.merchantCountry,
    customerCountry: country,
    accounts: context.accounts,
    quirks: context.quirks,
  });

  if (needsReview(revenue.reason)) {
    warnings.push(
      `Invoice ${invoice.number ?? invoice.id}: VAT treatment could not be determined — booked to ${revenue.account}.`,
    );
  }

  const row: BookingRow = {
    Umsatz: formatUmsatz(invoice.total, invoice.currency),
    'Soll-/Haben-Kennzeichen': invoice.total < 0 ? 'H' : 'S',
    Konto: context.accounts.debitor,
    'Gegenkonto (ohne BU-Schlüssel)': revenue.account,
    Belegdatum: formatBelegdatum(fromUnix(invoice.created)),
    // C12: the reference export names the merchant's country on every row, whoever the
    // customer is. A row reading "DE" for an Austrian customer invites the wrong conclusion.
    Buchungstext: invoiceText(invoice, context.quirks.merchantCountryInText ? context.merchantCountry : country),
    Festschreibung: '0',
    'Zusatzinformation - Art 1': 'Invoice-ID',
    'Zusatzinformation - Inhalt 1': invoice.id ?? '',
  };

  if (revenue.bookingKey) row['BU-Schlüssel'] = revenue.bookingKey;
  if (invoice.number) row['Belegfeld 1'] = truncate(sanitize(invoice.number), BELEGFELD1_MAX);
  // C5: compatibility mode leaves this column empty. Populating it lets DATEV run dunning
  // on the receivable, so strict mode does.
  if (invoice.due_date && !context.quirks.omitInvoiceDueDate) {
    row.Fälligkeit = formatBelegdatum(fromUnix(invoice.due_date));
  }

  const guid = invoice.id ? context.documentGuids.get(invoice.id) : undefined;
  if (guid) row.Beleglink = `BEDI "${guid}"`;

  applyCurrency(row, invoice.total, invoice.currency, invoice.id, context, warnings);

  return { row, warnings, revenue };
}

/**
 * Cancels a voided invoice, dated at the moment Stripe voided it.
 *
 * Two ways lead to the same net effect. Keeping the account pair and flipping Soll to Haben
 * leaves the revenue account in the position DATEV expects, so its tax automation still
 * applies and the reversal shows up as a revenue reduction — the same treatment credit notes
 * get here. Swapping `Konto` and `Gegenkonto` instead (C10) also nets to zero, but moves the
 * automatic account into the other field.
 */
function voidReversal(
  invoice: Stripe.Invoice,
  original: BookingRow,
  context: RechnungenContext,
): BookingRow {
  const voidedAt = invoice.status_transitions?.voided_at ?? invoice.created;
  const swap = context.quirks.reverseVoidBySwappingAccounts;

  const row: BookingRow = {
    ...original,
    'Soll-/Haben-Kennzeichen': swap
      ? original['Soll-/Haben-Kennzeichen']
      : original['Soll-/Haben-Kennzeichen'] === 'S'
        ? 'H'
        : 'S',
    Konto: swap ? original['Gegenkonto (ohne BU-Schlüssel)']! : original.Konto,
    'Gegenkonto (ohne BU-Schlüssel)': swap ? original.Konto : original['Gegenkonto (ohne BU-Schlüssel)'],
    Belegdatum: formatBelegdatum(fromUnix(voidedAt)),
    // The doubled space is what the reference export writes.
    Buchungstext: buchungstext(`Storno von ${swap ? ' ' : ''}${original.Buchungstext ?? ''}`),
  };

  delete row.Fälligkeit;

  const guid = invoice.id
    ? (context.documentGuids.get(`${invoice.id}#void`) ?? context.documentGuids.get(invoice.id))
    : undefined;
  if (guid) row.Beleglink = `BEDI "${guid}"`;

  return row;
}

function mapCreditNote(
  note: Stripe.CreditNote,
  context: RechnungenContext,
  revenueAccounts: Map<string, RevenueAccount>,
): { row: BookingRow | null; warnings: string[] } {
  const warnings: string[] = [];
  const invoiceId = typeof note.invoice === 'string' ? note.invoice : (note.invoice?.id ?? null);
  const invoice = invoiceId ? context.invoicesById.get(invoiceId) : undefined;

  // Reuse the revenue account of the original invoice so the reversal lands where the
  // revenue was booked, even when that invoice belongs to an earlier period.
  let revenue = invoiceId ? revenueAccounts.get(invoiceId) : undefined;
  if (!revenue && invoice) {
    revenue = selectRevenueAccount({
      invoice,
      merchantCountry: context.merchantCountry,
      customerCountry: resolveCustomerCountry(invoice),
      accounts: context.accounts,
      quirks: context.quirks,
    });
  }
  if (!revenue) {
    warnings.push(
      `Credit note ${note.number}: original invoice not available — booked to ${context.accounts.klaerung}.`,
    );
    revenue = { account: context.accounts.klaerung, bookingKey: '', reason: 'unresolved' };
  }

  const row: BookingRow = {
    Umsatz: formatUmsatz(note.total, note.currency),
    // Same account pair as the invoice, reversed direction.
    'Soll-/Haben-Kennzeichen': note.total < 0 ? 'S' : 'H',
    Konto: context.accounts.debitor,
    'Gegenkonto (ohne BU-Schlüssel)': revenue.account,
    Belegdatum: formatBelegdatum(fromUnix(note.created)),
    Buchungstext: buchungstext(
      invoice?.number
        ? `Gutschrift ${note.number} zu ${invoice.number}`
        : `Gutschrift ${note.number}`,
    ),
    Festschreibung: '0',
    'Zusatzinformation - Art 1': 'CreditNote-ID',
    'Zusatzinformation - Inhalt 1': note.id,
  };

  if (revenue.bookingKey) row['BU-Schlüssel'] = revenue.bookingKey;
  if (note.number) row['Belegfeld 1'] = truncate(sanitize(note.number), BELEGFELD1_MAX);

  const guid = context.documentGuids.get(note.id);
  if (guid) row.Beleglink = `BEDI "${guid}"`;

  applyCurrency(row, note.total, note.currency, invoiceId, context, warnings);

  return { row, warnings };
}

/**
 * Fills the foreign-currency fields when the document is not in the batch currency.
 *
 * DATEV wants the original amount in `Umsatz` plus the rate and the converted amount, so
 * the batch stays in one currency while the document keeps its own.
 */
function applyCurrency(
  row: BookingRow,
  amount: number,
  currency: string,
  invoiceId: string | null | undefined,
  context: RechnungenContext,
  warnings: string[],
): void {
  if (currency.toLowerCase() === context.batchCurrency.toLowerCase()) return;

  row['WKZ Umsatz'] = currency.toUpperCase();
  const rate = invoiceId ? context.exchangeRates.get(invoiceId) : undefined;

  if (rate === undefined || rate === 0) {
    throw new Error(
      `Invoice ${invoiceId ?? '(unknown)'} is in ${currency.toUpperCase()} but no exchange rate to ` +
        `${context.batchCurrency.toUpperCase()} could be derived. An unpaid foreign-currency invoice ` +
        'has no Stripe-provided rate; book it manually or exclude it from the period.',
    );
  }

  row.Kurs = formatKurs(rate);
  row.Basisumsatz = formatUmsatzMajor(toMajorUnits(amount, currency) * rate);
  row['WKZ Basisumsatz'] = context.batchCurrency.toUpperCase();
  warnings.push(
    `Document in ${currency.toUpperCase()} converted at ${formatKurs(rate)} — verify the rate against your records.`,
  );
}

/**
 * `R.Nr. <number> - <country> - <customer>`, truncated to the DATEV limit. The reference
 * export relies on that truncation: a 37-character company name is cut mid-word at 60.
 */
function invoiceText(invoice: Stripe.Invoice, country: string | null): string {
  const parts = [
    `R.Nr. ${invoice.number ?? invoice.id}`,
    country ?? null,
    invoice.customer_name ? sanitize(invoice.customer_name) : null,
  ].filter((part): part is string => Boolean(part));
  return buchungstext(parts.join(' - '));
}
