/**
 * Shared reading of invoice line items for both reports.
 */

import type Stripe from 'stripe';

export interface InvoiceLine {
  description: string;
  productId: string | null;
  priceId: string | null;
  currency: string;
  /** Amount excluding tax, in minor units. */
  netAmount: number;
  /** Billing period length in whole months; `null` for one-off items. */
  intervalMonths: number | null;
}

/** Reads the lines of an invoice into a shape both reports can work with. */
export function readInvoiceLines(
  invoice: Stripe.Invoice,
  prices: Map<string, Stripe.Price>,
): InvoiceLine[] {
  return (invoice.lines?.data ?? []).map((line) => {
    const priceId = line.pricing?.price_details?.price ?? null;
    const price = priceId ? prices.get(priceId) : undefined;
    return {
      description: line.description ?? '(no description)',
      productId: line.pricing?.price_details?.product ?? null,
      priceId,
      currency: line.currency ?? invoice.currency,
      netAmount: netAmountOf(line.amount ?? 0, line.taxes),
      intervalMonths: intervalMonths(price, line),
    };
  });
}

/** A line's tax entry, in the shape both invoice and credit note lines expose. */
interface TaxEntry {
  amount?: number | null;
  tax_behavior?: string | null;
}

/**
 * Strips tax from a line amount.
 *
 * With tax-exclusive pricing the amount is already net. With inclusive pricing the tax
 * sits inside it and has to come out, otherwise revenue reports overstate income by the
 * VAT rate.
 */
export function netAmountOf(amount: number, taxes: readonly TaxEntry[] | null | undefined): number {
  const inclusive = (taxes ?? [])
    .filter((tax) => tax.tax_behavior === 'inclusive')
    .reduce((sum, tax) => sum + (tax.amount ?? 0), 0);
  return amount - inclusive;
}

/**
 * Converts a recurring price into whole months.
 *
 * Only month- and year-based intervals produce a deferral; weekly or daily billing never
 * crosses a month boundary in a way that matters for the accrual report.
 */
function intervalMonths(
  price: Stripe.Price | undefined,
  line: Stripe.InvoiceLineItem,
): number | null {
  // A line that did not come from a subscription is a one-off charge.
  if (line.parent?.type !== 'subscription_item_details') return null;
  const recurring = price?.recurring;
  if (!recurring) return null;

  const count = recurring.interval_count ?? 1;
  switch (recurring.interval) {
    case 'month':
      return count;
    case 'year':
      return count * 12;
    default:
      return null;
  }
}
