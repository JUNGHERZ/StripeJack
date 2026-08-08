/**
 * Loads a recorded Stripe response from disk in the shape `buildExport` expects.
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type Stripe from 'stripe';
import type { ExpandedBalanceTransaction, StripeData } from '../../src/stripe/fetch.js';

interface SerialisedFixture {
  account: Stripe.Account;
  balanceTransactions: ExpandedBalanceTransaction[];
  invoices: Stripe.Invoice[];
  creditNotes: Stripe.CreditNote[];
  invoicesById: Record<string, Stripe.Invoice>;
  pricesById: Record<string, Stripe.Price>;
  invoiceIdByTransaction: Record<string, string>;
}

export async function loadFixture(dir: string): Promise<StripeData> {
  const raw = JSON.parse(await readFile(join(dir, 'stripe.json'), 'utf8')) as SerialisedFixture;
  return {
    account: raw.account,
    balanceTransactions: raw.balanceTransactions,
    invoices: raw.invoices,
    creditNotes: raw.creditNotes,
    invoicesById: new Map(Object.entries(raw.invoicesById)),
    pricesById: new Map(Object.entries(raw.pricesById)),
    invoiceIdByTransaction: new Map(Object.entries(raw.invoiceIdByTransaction)),
  };
}
