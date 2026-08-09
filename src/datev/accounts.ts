/**
 * Choosing the revenue account for an invoice.
 *
 * German VAT treatment of a sale depends on where the customer sits, whether they hold a
 * valid VAT identification number and which rate was actually charged. Stripe Tax records
 * all three, so the decision can be derived rather than configured per customer.
 *
 * The compatibility path is narrower: it looks only at the billing address and falls back
 * to EU-OSS when that is absent. A domestic sale without a stored billing address then
 * lands on the OSS account, which is why it is not the default — see
 * `docs/compatibility.md`, C2.
 */

import type Stripe from 'stripe';
import type { AccountsConfig, QuirkFlags } from '../config/types.js';
import { isEuCountry, standardVatRate } from './eu.js';

export interface RevenueAccount {
  /** Ledger account the revenue is posted to. */
  account: string;
  /** Posting key, empty when the account carries its own tax automation. */
  bookingKey: string;
  /** Which branch of the decision produced this result; surfaced in logs and the manifest. */
  reason: RevenueReason;
}

export type RevenueReason =
  | 'domestic-standard'
  | 'domestic-reduced'
  | 'eu-reverse-charge'
  | 'eu-oss'
  | 'eu-domestic-rate-standard'
  | 'eu-domestic-rate-reduced'
  | 'third-country'
  | 'fallback-standard'
  | 'compat-domestic'
  | 'compat-eu-oss'
  | 'unresolved';

export interface RevenueContext {
  invoice: Stripe.Invoice;
  /** ISO country of the merchant, from `account.country`. */
  merchantCountry: string;
  /** Country resolved from the invoice; see {@link resolveCustomerCountry}. */
  customerCountry: string | null;
  accounts: AccountsConfig;
  quirks: QuirkFlags;
}

/**
 * Resolves the customer country.
 *
 * `customer_address` is the billing address and the primary source. Invoices created
 * through Checkout or the Customer Portal sometimes carry only a shipping address, and
 * card payments always expose the billing country on the charge — both are used as
 * fallbacks rather than treating the invoice as foreign.
 */
export function resolveCustomerCountry(
  invoice: Stripe.Invoice,
  charge?: Stripe.Charge | null,
): string | null {
  return (
    invoice.customer_address?.country ??
    invoice.customer_shipping?.address?.country ??
    charge?.billing_details?.address?.country ??
    null
  );
}

/** Country as the compatibility path sees it: billing address only. */
export function resolveBillingCountry(invoice: Stripe.Invoice): string | null {
  return invoice.customer_address?.country ?? null;
}

export function selectRevenueAccount(context: RevenueContext): RevenueAccount {
  return context.quirks.addressOnlyRevenueAccount ? compatSelect(context) : strictSelect(context);
}

function strictSelect(context: RevenueContext): RevenueAccount {
  const { accounts, customerCountry, merchantCountry, invoice } = context;
  const tax = summariseTax(invoice);

  if (!customerCountry) {
    // Booking an unknown jurisdiction to a revenue account would guess at the VAT
    // treatment; the suspense account forces a human decision instead.
    return fallbackOrSuspense(accounts, 'unresolved');
  }

  const country = customerCountry.toUpperCase();
  const merchant = merchantCountry.toUpperCase();

  if (country === merchant) {
    if (tax.ratePercent === null || tax.ratePercent === 0) {
      return fallbackOrSuspense(accounts, 'unresolved');
    }
    return isReducedRate(tax.ratePercent, merchant)
      ? pick(accounts.erloesErmaessigt, accounts.buErmaessigt, 'domestic-reduced', accounts)
      : pick(accounts.erloesRegel, accounts.buRegel, 'domestic-standard', accounts);
  }

  if (isEuCountry(country)) {
    if (tax.reverseCharge || (tax.ratePercent === 0 && hasEuVatId(invoice))) {
      return pick(accounts.erloesReverseChargeEu, '', 'eu-reverse-charge', accounts);
    }
    if (tax.ratePercent === null) return fallbackOrSuspense(accounts, 'unresolved');

    // A rate that matches the customer's country rather than ours means the sale was
    // taxed in the country of destination — that is the One-Stop-Shop case.
    const chargedForeignRate = matchesCountryRate(tax.ratePercent, country);
    const chargedDomesticRate = matchesCountryRate(tax.ratePercent, merchant);

    if (chargedForeignRate && !chargedDomesticRate) {
      return pick(accounts.erloesEuOss, accounts.buEuOss, 'eu-oss', accounts);
    }
    return isReducedRate(tax.ratePercent, merchant)
      ? pick(accounts.erloesEuErmaessigt, accounts.buEuErmaessigt, 'eu-domestic-rate-reduced', accounts)
      : pick(accounts.erloesEuRegel, accounts.buEuRegel, 'eu-domestic-rate-standard', accounts);
  }

  return pick(accounts.erloesDrittland, '', 'third-country', accounts);
}

/**
 * The compatibility classification.
 *
 * It follows the same idea as the strict path but reads less: the country comes from the
 * billing address alone, and where the strict path would stop and ask, this one commits.
 * A sale with no billing address is declared as a distance sale, and a sale outside the EU
 * — or any sale that carried no tax — goes to the suspense account rather than to the
 * third-country revenue account, even when one is configured.
 */
function compatSelect(context: RevenueContext): RevenueAccount {
  const { accounts, invoice, merchantCountry } = context;
  const tax = summariseTax(invoice);
  const suspense: RevenueAccount = { account: accounts.klaerung, bookingKey: '', reason: 'unresolved' };
  const oss: RevenueAccount = {
    account: accounts.erloesEuOss || accounts.erloesRegel,
    bookingKey: accounts.buEuOss,
    reason: 'compat-eu-oss',
  };

  if (tax.reverseCharge) {
    return accounts.erloesReverseChargeEu
      ? { account: accounts.erloesReverseChargeEu, bookingKey: '', reason: 'eu-reverse-charge' }
      : suspense;
  }

  const country = resolveBillingCountry(invoice);
  // No address at all takes the One-Stop-Shop branch — this is what puts a domestic sale
  // into the VAT return as a distance sale.
  if (!country) return oss;

  // The tax has to be one Stripe classified itself. A manually applied rate reports
  // `not_available`, a sale outside the scheme `not_collecting` or `not_supported` — all of
  // which land here rather than on a revenue account, however plausible the rate looks.
  if (!tax.classified || tax.ratePercent === null) return suspense;

  const upper = country.toUpperCase();
  if (upper === merchantCountry.toUpperCase()) {
    return isReducedRate(tax.ratePercent, upper)
      ? { account: accounts.erloesErmaessigt || accounts.erloesRegel, bookingKey: accounts.buErmaessigt, reason: 'compat-domestic' }
      : { account: accounts.erloesRegel, bookingKey: accounts.buRegel, reason: 'compat-domestic' };
  }

  return isEuCountry(upper) ? oss : suspense;
}

interface TaxSummary {
  /** Effective VAT rate in percent, or `null` when the invoice carries no tax data. */
  ratePercent: number | null;
  reverseCharge: boolean;
  /** Whether Stripe itself rated the sale, rather than a rate being applied by hand. */
  classified: boolean;
}

/**
 * Derives the effective VAT rate from the invoice totals.
 *
 * The rate is computed from tax over taxable base rather than read from a rate object,
 * because invoices can mix `tax_rate_details` and inclusive pricing.
 */
export function summariseTax(invoice: Stripe.Invoice): TaxSummary {
  const taxes = invoice.total_taxes ?? [];
  if (taxes.length === 0) {
    return { ratePercent: invoice.total === 0 ? null : 0, reverseCharge: false, classified: false };
  }

  const reverseCharge = taxes.some((tax) => tax.taxability_reason === 'reverse_charge');
  const classified = taxes.every(
    (tax) => tax.taxability_reason === 'standard_rated' || tax.taxability_reason === 'reduced_rated',
  );
  const taxableAmount = taxes.reduce((sum, tax) => sum + (tax.taxable_amount ?? 0), 0);
  const taxAmount = taxes.reduce((sum, tax) => sum + (tax.amount ?? 0), 0);

  if (taxableAmount === 0) return { ratePercent: 0, reverseCharge, classified };
  return { ratePercent: (taxAmount / taxableAmount) * 100, reverseCharge, classified };
}

function hasEuVatId(invoice: Stripe.Invoice): boolean {
  return (invoice.customer_tax_ids ?? []).some((id) => id.type === 'eu_vat' && Boolean(id.value));
}

/** True when the rate is materially below the country's standard rate. */
function isReducedRate(ratePercent: number, country: string): boolean {
  const standard = standardVatRate(country);
  if (standard === null) return false;
  return ratePercent < standard - 0.5;
}

function matchesCountryRate(ratePercent: number, country: string): boolean {
  const standard = standardVatRate(country);
  if (standard === null) return false;
  // Reduced rates never come close to the standard rate, so a 0.5 pp window is safe.
  return Math.abs(ratePercent - standard) < 0.5;
}

/**
 * Falls back to the configured catch-all revenue account, or to the suspense account when
 * none is set — never to a guess.
 */
function fallbackOrSuspense(accounts: AccountsConfig, reason: RevenueReason): RevenueAccount {
  if (accounts.erloesStandard) {
    return { account: accounts.erloesStandard, bookingKey: '', reason: 'fallback-standard' };
  }
  return { account: accounts.klaerung, bookingKey: '', reason };
}

function pick(
  account: string,
  bookingKey: string,
  reason: RevenueReason,
  accounts: AccountsConfig,
): RevenueAccount {
  if (!account) return fallbackOrSuspense(accounts, reason);
  return { account, bookingKey, reason };
}

/** Reasons that mean the booking needs manual review. */
export function needsReview(reason: RevenueReason): boolean {
  return reason === 'unresolved';
}
