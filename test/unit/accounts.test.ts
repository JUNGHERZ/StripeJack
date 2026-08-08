/**
 * The revenue-account decision tree.
 *
 * These cases have no counterpart in the reference export — the account it was taken from
 * sells domestically only — so they are exercised against synthetic invoices instead.
 */

import { describe, expect, it } from 'vitest';
import type Stripe from 'stripe';
import { resolveCustomerCountry, selectRevenueAccount, summariseTax } from '../../src/datev/accounts.js';
import { quirksFor } from '../../src/config/profiles.js';
import type { AccountsConfig } from '../../src/config/types.js';

const ACCOUNTS: AccountsConfig = {
  debitor: '10004',
  gebuehren: '6855',
  buGebuehren: '',
  geldtransit: '1461',
  guthaben: '1802',
  klaerung: '1370',
  erloesRegel: '4402',
  buRegel: '',
  erloesErmaessigt: '4302',
  buErmaessigt: '',
  erloesStandard: '',
  erloesReverseChargeEu: '4336',
  erloesDrittland: '4338',
  erloesEuRegel: '4316',
  buEuRegel: '',
  erloesEuErmaessigt: '4311',
  buEuErmaessigt: '',
  erloesEuOss: '4331',
  buEuOss: '',
  transfer: '',
  erloesApplicationFees: '',
  buApplicationFees: '',
};

interface InvoiceOptions {
  country?: string | null;
  shippingCountry?: string | null;
  /** Tax charged and the base it was charged on, both in minor units. */
  tax?: { amount: number; taxable: number; reason?: string };
  vatId?: string;
  total?: number;
}

function invoice(options: InvoiceOptions): Stripe.Invoice {
  return {
    id: 'in_test',
    number: 'TEST-1',
    total: options.total ?? 11900,
    currency: 'eur',
    customer_address: options.country ? ({ country: options.country } as Stripe.Address) : null,
    customer_shipping: options.shippingCountry
      ? ({ address: { country: options.shippingCountry } } as Stripe.Invoice['customer_shipping'])
      : null,
    customer_tax_ids: options.vatId ? [{ type: 'eu_vat', value: options.vatId }] : [],
    total_taxes: options.tax
      ? [
          {
            amount: options.tax.amount,
            taxable_amount: options.tax.taxable,
            taxability_reason: options.tax.reason ?? 'standard_rated',
          } as NonNullable<Stripe.Invoice['total_taxes']>[number],
        ]
      : [],
  } as unknown as Stripe.Invoice;
}

function pick(options: InvoiceOptions, profile: 'strict' | 'compat' = 'strict') {
  const built = invoice(options);
  return selectRevenueAccount({
    invoice: built,
    merchantCountry: 'DE',
    customerCountry: resolveCustomerCountry(built),
    accounts: ACCOUNTS,
    quirks: quirksFor(profile),
  });
}

describe('domestic sales', () => {
  it('books the standard rate to the standard revenue account', () => {
    expect(pick({ country: 'DE', tax: { amount: 1900, taxable: 10000 } })).toMatchObject({
      account: '4402',
      reason: 'domestic-standard',
    });
  });

  it('books the reduced rate separately', () => {
    expect(pick({ country: 'DE', tax: { amount: 700, taxable: 10000 } })).toMatchObject({
      account: '4302',
      reason: 'domestic-reduced',
    });
  });

  it('sends an untaxed domestic sale to the suspense account rather than guessing', () => {
    expect(pick({ country: 'DE', tax: { amount: 0, taxable: 10000 } })).toMatchObject({
      account: '1370',
    });
  });
});

describe('EU sales', () => {
  it('books a reverse-charge sale to its own account', () => {
    expect(
      pick({ country: 'AT', tax: { amount: 0, taxable: 10000, reason: 'reverse_charge' } }),
    ).toMatchObject({ account: '4336', reason: 'eu-reverse-charge' });
  });

  it('treats a zero-rated sale with a valid VAT id as reverse charge', () => {
    expect(pick({ country: 'FR', tax: { amount: 0, taxable: 10000 }, vatId: 'FR12345678901' })).toMatchObject({
      account: '4336',
    });
  });

  it('books a sale taxed at the destination rate as One-Stop-Shop', () => {
    // 20 % is Austria's standard rate, not Germany's.
    expect(pick({ country: 'AT', tax: { amount: 2000, taxable: 10000 } })).toMatchObject({
      account: '4331',
      reason: 'eu-oss',
    });
  });

  it('books a sale taxed at the domestic rate to the intra-community account', () => {
    expect(pick({ country: 'AT', tax: { amount: 1900, taxable: 10000 } })).toMatchObject({
      account: '4316',
      reason: 'eu-domestic-rate-standard',
    });
  });

  it('separates the reduced intra-community rate', () => {
    expect(pick({ country: 'AT', tax: { amount: 700, taxable: 10000 } })).toMatchObject({
      account: '4311',
      reason: 'eu-domestic-rate-reduced',
    });
  });
});

describe('third countries', () => {
  it('books outside the EU to the third-country account', () => {
    expect(pick({ country: 'US', tax: { amount: 0, taxable: 10000 } })).toMatchObject({
      account: '4338',
      reason: 'third-country',
    });
  });

  it('treats Great Britain as a third country and Northern Ireland as EU', () => {
    expect(pick({ country: 'GB', tax: { amount: 0, taxable: 10000 } })).toMatchObject({ account: '4338' });
    expect(
      pick({ country: 'XI', tax: { amount: 0, taxable: 10000, reason: 'reverse_charge' } }),
    ).toMatchObject({ account: '4336' });
  });
});

describe('country resolution', () => {
  it('falls back to the shipping address when there is no billing address', () => {
    // The case that motivates the fallback chain: a domestic sale with 19 % VAT and no
    // stored billing address would otherwise land on the One-Stop-Shop account.
    expect(pick({ country: null, shippingCountry: 'DE', tax: { amount: 1900, taxable: 10000 } })).toMatchObject({
      account: '4402',
    });
    expect(
      pick({ country: null, shippingCountry: 'DE', tax: { amount: 1900, taxable: 10000 } }, 'compat'),
    ).toMatchObject({ account: '4331', reason: 'compat-eu-oss' });
  });

  it('uses the suspense account when no country can be found at all', () => {
    expect(pick({ country: null, tax: { amount: 1900, taxable: 10000 } })).toMatchObject({
      account: '1370',
      reason: 'unresolved',
    });
  });

  it('uses the configured catch-all account when one is set', () => {
    const built = invoice({ country: null });
    expect(
      selectRevenueAccount({
        invoice: built,
        merchantCountry: 'DE',
        customerCountry: null,
        accounts: { ...ACCOUNTS, erloesStandard: '4400' },
        quirks: quirksFor('strict'),
      }),
    ).toMatchObject({ account: '4400', reason: 'fallback-standard' });
  });
});

describe('summariseTax', () => {
  it('derives the effective rate from the totals', () => {
    expect(summariseTax(invoice({ tax: { amount: 1900, taxable: 10000 } })).ratePercent).toBeCloseTo(19);
    expect(summariseTax(invoice({ tax: { amount: 0, taxable: 10000, reason: 'reverse_charge' } })).reverseCharge).toBe(
      true,
    );
  });

  it('reports no rate at all for an invoice without tax data or amount', () => {
    expect(summariseTax(invoice({ total: 0 })).ratePercent).toBeNull();
  });
});
