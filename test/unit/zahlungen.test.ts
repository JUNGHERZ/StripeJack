/**
 * Booking rules for balance transactions that the reference month does not contain:
 * refunds, disputes, Connect transfers and unknown types.
 */

import { describe, expect, it } from 'vitest';
import type Stripe from 'stripe';
import { IGNORED_TRANSACTION_TYPES, mapBalanceTransactions } from '../../src/datev/zahlungen.js';
import type { ZahlungenContext } from '../../src/datev/zahlungen.js';
import type { ExpandedBalanceTransaction } from '../../src/stripe/fetch.js';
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
  erloesErmaessigt: '',
  buErmaessigt: '',
  erloesStandard: '',
  erloesReverseChargeEu: '',
  erloesDrittland: '',
  erloesEuRegel: '',
  buEuRegel: '',
  erloesEuErmaessigt: '',
  buEuErmaessigt: '',
  erloesEuOss: '',
  buEuOss: '',
  transfer: '70000',
  erloesApplicationFees: '4200',
  buApplicationFees: '',
};

function context(overrides: Partial<ZahlungenContext> = {}): ZahlungenContext {
  return {
    accounts: ACCOUNTS,
    quirks: quirksFor('strict'),
    invoiceNumbers: new Map([['in_1', 'RE-1001']]),
    invoiceIdByTransaction: new Map([['txn_payment', 'in_1']]),
    documentGuids: new Map(),
    ...overrides,
  };
}

function transaction(
  overrides: Partial<ExpandedBalanceTransaction> & { type: Stripe.BalanceTransaction.Type },
): ExpandedBalanceTransaction {
  return {
    id: 'txn_test',
    object: 'balance_transaction',
    amount: 10000,
    fee: 0,
    net: 10000,
    currency: 'eur',
    created: Date.parse('2026-07-15T12:00:00Z') / 1000,
    fee_details: [],
    description: null,
    source: null,
    ...overrides,
  } as ExpandedBalanceTransaction;
}

describe('internal balance movements', () => {
  it('skips holds and releases that net to zero', () => {
    const result = mapBalanceTransactions(
      [...IGNORED_TRANSACTION_TYPES].map((type, index) =>
        transaction({ id: `txn_${index}`, type: type as Stripe.BalanceTransaction.Type }),
      ),
      context(),
    );
    expect(result.rows).toHaveLength(0);
  });
});

describe('payments', () => {
  it('books the gross amount against the receivable and the fee as an expense', () => {
    const result = mapBalanceTransactions(
      [transaction({ id: 'txn_payment', type: 'payment', amount: 11900, fee: 204, net: 11696,
        fee_details: [{ description: 'Stripe processing fees' } as Stripe.BalanceTransaction.FeeDetail] })],
      context(),
    );

    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({
      Umsatz: '2,04',
      'Soll-/Haben-Kennzeichen': 'S',
      Konto: '6855',
      'Gegenkonto (ohne BU-Schlüssel)': '1802',
      'Belegfeld 1': 'RE-1001',
      Buchungstext: 'Stripe processing fees zu Zahlung (txn_payment)',
    });
    expect(result.rows[1]).toMatchObject({
      Umsatz: '119,00',
      Konto: '1802',
      'Gegenkonto (ohne BU-Schlüssel)': '10004',
    });
  });

  it('omits the fee record when there is no fee', () => {
    const result = mapBalanceTransactions(
      [transaction({ id: 'txn_payment', type: 'payment', fee: 0 })],
      context(),
    );
    expect(result.rows).toHaveLength(1);
  });

  it('reverses a refund and keeps the account pair', () => {
    const result = mapBalanceTransactions(
      [transaction({ id: 'txn_payment', type: 'payment_refund', amount: -11900, fee: 0, net: -11900 })],
      context(),
    );
    expect(result.rows[0]).toMatchObject({
      Umsatz: '119,00',
      'Soll-/Haben-Kennzeichen': 'H',
      Konto: '1802',
      'Gegenkonto (ohne BU-Schlüssel)': '10004',
      Buchungstext: 'Rückerstattung (txn_payment)',
    });
  });

  it('routes a payment without an invoice to the suspense account and warns', () => {
    const result = mapBalanceTransactions(
      [transaction({ id: 'txn_orphan', type: 'charge' })],
      context(),
    );
    expect(result.rows[0]).toMatchObject({ 'Gegenkonto (ohne BU-Schlüssel)': '1370' });
    expect(result.warnings[0]).toContain('no invoice reference');
  });
});

describe('payouts', () => {
  it('books money leaving the balance through the transit account', () => {
    const result = mapBalanceTransactions(
      [transaction({ type: 'payout', amount: -17518, net: -17518,
        source: { object: 'payout', description: 'STRIPE PAYOUT' } as Stripe.Payout })],
      context(),
    );
    expect(result.rows[0]).toMatchObject({
      Umsatz: '175,18',
      'Soll-/Haben-Kennzeichen': 'S',
      Konto: '1461',
      'Gegenkonto (ohne BU-Schlüssel)': '1802',
      Buchungstext: 'Auszahlung (STRIPE PAYOUT)',
    });
  });

  it('reverses a failed payout', () => {
    const result = mapBalanceTransactions(
      [transaction({ type: 'payout_failure', amount: 17518, net: 17518 })],
      context(),
    );
    expect(result.rows[0]).toMatchObject({
      'Soll-/Haben-Kennzeichen': 'H',
      Konto: '1461',
      Buchungstext: 'Auszahlung storniert (STRIPE PAYOUT)',
    });
  });
});

describe('Connect', () => {
  it('books a transfer against the configured creditor account', () => {
    const result = mapBalanceTransactions(
      [transaction({ type: 'transfer', amount: -5000, net: -5000,
        source: { object: 'transfer', destination: 'acct_connected' } as unknown as Stripe.Transfer })],
      context(),
    );
    expect(result.rows[0]).toMatchObject({
      Konto: '70000',
      'Gegenkonto (ohne BU-Schlüssel)': '1802',
      Buchungstext: 'Transfer an acct_connected (txn_test)',
    });
  });

  it('books an application fee as platform revenue', () => {
    const result = mapBalanceTransactions(
      [transaction({ type: 'application_fee', amount: 500, net: 500, description: 'Application fee' })],
      context(),
    );
    expect(result.rows[0]).toMatchObject({ Konto: '1802', 'Gegenkonto (ohne BU-Schlüssel)': '4200' });
  });

  it('falls back to the suspense account when no Connect accounts are configured', () => {
    const result = mapBalanceTransactions(
      [transaction({ type: 'transfer', amount: -5000, net: -5000 })],
      context({ accounts: { ...ACCOUNTS, transfer: '' } }),
    );
    expect(result.rows[0]).toMatchObject({ Konto: '1370' });
    expect(result.warnings[0]).toContain('KONTO_TRANSFER');
  });
});

describe('anything unclassifiable', () => {
  it('books a dispute to the suspense account and warns', () => {
    const result = mapBalanceTransactions(
      [transaction({ type: 'adjustment', amount: -11900, net: -13400, description: 'Chargeback withdrawal' })],
      context(),
    );
    expect(result.rows[0]).toMatchObject({ Konto: '1370', Buchungstext: 'Chargeback withdrawal' });
    expect(result.warnings[0]).toContain('review manually');
  });

  it('does not drop a transaction type it has never seen', () => {
    const result = mapBalanceTransactions(
      [transaction({ type: 'something_new' as Stripe.BalanceTransaction.Type, net: -100 })],
      context(),
    );
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ Konto: '1370' });
    expect(result.warnings[0]).toContain('Unknown balance transaction type');
  });
});

describe('the compatibility posting-key switch', () => {
  it('writes the literal string null only under the compat profile', () => {
    const compat = mapBalanceTransactions(
      [transaction({ id: 'txn_payment', type: 'payment', fee: 204 })],
      context({ quirks: quirksFor('compat') }),
    );
    expect(compat.rows[0]?.['BU-Schlüssel']).toBe('null');

    const strict = mapBalanceTransactions(
      [transaction({ id: 'txn_payment', type: 'payment', fee: 204 })],
      context(),
    );
    expect(strict.rows[0]?.['BU-Schlüssel']).toBeUndefined();
  });
});

describe('a refunded fee', () => {
  // Stripe credits a fee back as a positive amount, e.g. when a Radar or Connect billing
  // period is corrected. Booking it to the debit side would raise the expense instead of
  // lowering it.
  const refundedFee = transaction({
    type: 'stripe_fee',
    amount: 2,
    net: 2,
    description: 'Radar (2026-06-01 - 2026-07-20): Radar for Fraud Teams',
  });

  it('lands on the credit side of the fee account under strict', () => {
    const result = mapBalanceTransactions([refundedFee], context());
    expect(result.rows[0]?.Konto).toBe('6855');
    expect(result.rows[0]?.['Soll-/Haben-Kennzeichen']).toBe('H');
    expect(result.rows[0]?.Umsatz).toBe('0,02');
  });

  it('is debited like any other fee under compat', () => {
    const result = mapBalanceTransactions([refundedFee], context({ quirks: quirksFor('compat') }));
    expect(result.rows[0]?.['Soll-/Haben-Kennzeichen']).toBe('S');
  });

  it('leaves an ordinary fee on the debit side in both profiles', () => {
    const charged = transaction({ type: 'stripe_fee', amount: -54, net: -54 });
    for (const profile of ['strict', 'compat'] as const) {
      const result = mapBalanceTransactions([charged], context({ quirks: quirksFor(profile) }));
      expect(result.rows[0]?.['Soll-/Haben-Kennzeichen']).toBe('S');
    }
  });
});
