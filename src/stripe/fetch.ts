/**
 * Data collection from the Stripe API.
 *
 * Everything the export needs is gathered up front so that the mapping layer is pure and
 * testable: balance transactions with their source object, every invoice referenced by
 * those transactions (which may predate the period), and the credit notes issued within it.
 */

import type Stripe from 'stripe';
import type { Period } from '../util/date.js';
import { periodEndUnix, periodStartUnix } from '../util/date.js';
import type { Logger } from '../util/logger.js';

/** A balance transaction with its `source` object resolved. */
export type ExpandedBalanceTransaction = Stripe.BalanceTransaction & {
  source: Stripe.BalanceTransaction['source'];
};

export interface StripeData {
  account: Stripe.Account;
  /** All balance transactions created in the period, newest first (the API default). */
  balanceTransactions: ExpandedBalanceTransaction[];
  /** Invoices created in the period, newest first. */
  invoices: Stripe.Invoice[];
  /** Credit notes created in the period, newest first. */
  creditNotes: Stripe.CreditNote[];
  /**
   * Every invoice referenced anywhere, keyed by id — including invoices from earlier
   * periods that were only paid within this one.
   */
  invoicesById: Map<string, Stripe.Invoice>;
  /**
   * Prices referenced by invoice lines, keyed by id. Needed for the billing interval,
   * which the line item itself no longer carries.
   */
  pricesById: Map<string, Stripe.Price>;
  /** Invoice id per balance transaction id, for the transactions that settle an invoice. */
  invoiceIdByTransaction: Map<string, string>;
}

export async function fetchAll(
  stripe: Stripe,
  period: Period,
  log: Logger,
): Promise<StripeData> {
  const created = { gte: periodStartUnix(period), lte: periodEndUnix(period) };

  const account = await stripe.accounts.retrieve();
  log.debug('Stripe account resolved', { accountId: account.id, country: account.country });

  const balanceTransactions = (await collect(
    stripe.balanceTransactions.list({ created, limit: 100, expand: ['data.source'] }),
  )) as ExpandedBalanceTransaction[];
  log.info('Balance transactions fetched', { count: balanceTransactions.length });

  const invoices = await collect(
    stripe.invoices.list({ created, limit: 100, expand: ['data.customer'] }),
  );
  log.info('Invoices fetched', { count: invoices.length });

  const creditNotes = await collect(stripe.creditNotes.list({ created, limit: 100 }));
  if (creditNotes.length > 0) log.info('Credit notes fetched', { count: creditNotes.length });

  const invoicesById = new Map(invoices.map((invoice) => [invoice.id!, invoice]));
  const invoiceIdByTransaction = await resolveInvoiceLinks(stripe, balanceTransactions, log);

  // Payments in this period frequently settle invoices issued in an earlier one; those
  // invoices are not in the list above but we still need their number and PDF.
  const missing = new Set<string>();
  for (const invoiceId of invoiceIdByTransaction.values()) {
    if (!invoicesById.has(invoiceId)) missing.add(invoiceId);
  }
  for (const note of creditNotes) {
    const invoiceId = idOf(note.invoice);
    if (invoiceId && !invoicesById.has(invoiceId)) missing.add(invoiceId);
  }

  for (const invoiceId of missing) {
    try {
      const invoice = await stripe.invoices.retrieve(invoiceId, { expand: ['customer'] });
      invoicesById.set(invoiceId, invoice);
    } catch (error) {
      log.warn('Referenced invoice could not be retrieved', {
        invoiceId,
        reason: (error as Error).message,
      });
    }
  }
  if (missing.size > 0) {
    log.debug('Invoices from earlier periods resolved', { count: missing.size });
  }

  // Invoices with more than ten lines report only the first page inline.
  for (const invoice of invoicesById.values()) {
    if (invoice.lines?.has_more && invoice.id) {
      invoice.lines.data = await collect(
        stripe.invoices.listLineItems(invoice.id, { limit: 100 }),
      );
      invoice.lines.has_more = false;
    }
  }

  const pricesById = await fetchPrices(stripe, invoices, log);

  return {
    account,
    balanceTransactions,
    invoices,
    creditNotes,
    invoicesById,
    pricesById,
    invoiceIdByTransaction,
  };
}

/**
 * Links payment transactions to the invoices they settle.
 *
 * Current Stripe API versions no longer expose `invoice` on a charge; the relation lives
 * in the `invoice_payments` collection, queried by payment intent. Charges created
 * outside the invoicing flow simply have no link, which is a valid outcome — the caller
 * books those to the suspense account.
 */
async function resolveInvoiceLinks(
  stripe: Stripe,
  transactions: ExpandedBalanceTransaction[],
  log: Logger,
): Promise<Map<string, string>> {
  const links = new Map<string, string>();
  // One lookup per payment intent, not per transaction: a refund shares the intent of the
  // charge it reverses.
  const byIntent = new Map<string, string[]>();

  for (const transaction of transactions) {
    const source = transaction.source;
    if (!source || typeof source === 'string') continue;

    // Some sources carry the invoice directly (older API shapes, and refunds via charge).
    const direct = 'invoice' in source ? idOf(source.invoice as string | { id: string } | null) : null;
    if (direct) {
      links.set(transaction.id, direct);
      continue;
    }

    const intentId = paymentIntentOf(source);
    if (!intentId) continue;
    const existing = byIntent.get(intentId);
    if (existing) existing.push(transaction.id);
    else byIntent.set(intentId, [transaction.id]);
  }

  for (const [intentId, transactionIds] of byIntent) {
    try {
      const payments = await stripe.invoicePayments.list({
        payment: { type: 'payment_intent', payment_intent: intentId },
        limit: 1,
      });
      const invoiceId = idOf(payments.data[0]?.invoice as string | { id: string } | undefined);
      if (!invoiceId) continue;
      for (const transactionId of transactionIds) links.set(transactionId, invoiceId);
    } catch (error) {
      log.warn('Invoice link could not be resolved', {
        paymentIntent: intentId,
        reason: (error as Error).message,
      });
    }
  }

  log.debug('Invoice links resolved', { count: links.size });
  return links;
}

function paymentIntentOf(source: Record<string, unknown> | object): string | null {
  if ('payment_intent' in source) {
    return idOf((source as { payment_intent?: string | { id: string } | null }).payment_intent);
  }
  // A refund points at its charge, which carries the intent.
  if ('charge' in source) {
    const charge = (source as { charge?: string | Stripe.Charge | null }).charge;
    if (charge && typeof charge !== 'string') return idOf(charge.payment_intent);
  }
  return null;
}

/**
 * Resolves the prices behind the invoice lines. The billing interval decides whether
 * revenue has to be deferred, and current API versions expose only the price id on a line.
 */
async function fetchPrices(
  stripe: Stripe,
  invoices: Stripe.Invoice[],
  log: Logger,
): Promise<Map<string, Stripe.Price>> {
  const priceIds = new Set<string>();
  for (const invoice of invoices) {
    for (const line of invoice.lines?.data ?? []) {
      const priceId = line.pricing?.price_details?.price;
      if (priceId) priceIds.add(priceId);
    }
  }

  const prices = new Map<string, Stripe.Price>();
  for (const priceId of priceIds) {
    try {
      prices.set(priceId, await stripe.prices.retrieve(priceId));
    } catch (error) {
      log.warn('Price could not be retrieved', { priceId, reason: (error as Error).message });
    }
  }
  return prices;
}

/** Normalises a Stripe field that is either an id or an expanded object. */
export function idOf(value: string | { id?: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === 'string' ? value : (value.id ?? null);
}

/** Walks every page of a Stripe list and returns the flattened result. */
async function collect<T>(list: Stripe.ApiListPromise<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of list) items.push(item);
  return items;
}

/** Downloads a PDF, following the redirect Stripe issues for hosted documents. */
export async function downloadPdf(url: string, apiKey: string): Promise<Buffer> {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${apiKey}` },
    redirect: 'follow',
  });
  if (!response.ok) {
    throw new Error(`Failed to download ${url}: HTTP ${response.status} ${response.statusText}`);
  }
  return Buffer.from(await response.arrayBuffer());
}
