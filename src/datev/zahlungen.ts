/**
 * Maps Stripe balance transactions to DATEV booking records — the "Zahlungen" batch.
 *
 * The Stripe balance is modelled as a bank-like account (`KONTO_GUTHABEN`). Money moving
 * into it comes from receivables, money leaving it goes to fees, to transfers or through
 * money-in-transit to the real bank account. Every record therefore has the balance
 * account on one side.
 */

import type Stripe from 'stripe';
import type { AccountsConfig, QuirkFlags } from '../config/types.js';
import type { ExpandedBalanceTransaction } from '../stripe/fetch.js';
import { formatBelegdatum, fromUnix } from '../util/date.js';
import { formatUmsatz } from '../util/money.js';
import { BELEGFELD1_MAX, buchungstext, sanitize, truncate } from '../util/text.js';
import type { BookingRow } from './extf-writer.js';

/**
 * Balance transaction types that only reshuffle money inside the Stripe balance.
 *
 * Stripe emits a hold and a matching release for every payout when a minimum balance is
 * configured, and the same pattern for network reserves. Each pair nets to zero and moves
 * nothing in or out, so booking them would only add noise — roughly thirty pointless rows
 * a month on an account that pays out daily.
 */
export const IGNORED_TRANSACTION_TYPES: ReadonlySet<string> = new Set([
  'payout_minimum_balance_hold',
  'payout_minimum_balance_release',
  'payment_network_reserve_hold',
  'payment_network_reserve_release',
]);

/**
 * Recognises the funding mechanics Stripe emits around a payout that draws on the pending
 * balance.
 *
 * Such a payout arrives as a cluster of four records sharing one `po_` source: an `advance`
 * moving the amount from pending to available, one or more `advance_funding` records taking
 * the same total out of pending again, and the `payout` itself. The first three net to zero
 * and move no money in or out — only the payout does, and it is booked on its own.
 *
 * The source is what makes this safe to skip. Stripe uses the same two types for Capital
 * financing, where money genuinely arrives and is repaid; those records point at a different
 * object and keep going to the suspense account with a warning.
 */
function isPayoutFunding(transaction: ExpandedBalanceTransaction): boolean {
  if (transaction.type !== 'advance' && transaction.type !== 'advance_funding') return false;
  const source = transaction.source;
  if (typeof source === 'string') return source.startsWith('po_');
  return source?.object === 'payout';
}

export interface ZahlungenContext {
  accounts: AccountsConfig;
  quirks: QuirkFlags;
  /** Invoice number per invoice id, for `Belegfeld 1`. */
  invoiceNumbers: Map<string, string>;
  /** Invoice id per balance transaction id. */
  invoiceIdByTransaction: Map<string, string>;
  /** BEDI document GUID per invoice id, for `Beleglink` in strict mode. */
  documentGuids: Map<string, string>;
}

export interface MappedTransaction {
  rows: BookingRow[];
  warnings: string[];
}

/** Maps every transaction, preserving the API's ordering (newest first). */
export function mapBalanceTransactions(
  transactions: ExpandedBalanceTransaction[],
  context: ZahlungenContext,
): MappedTransaction {
  const rows: BookingRow[] = [];
  const warnings: string[] = [];

  for (const transaction of transactions) {
    if (IGNORED_TRANSACTION_TYPES.has(transaction.type)) continue;
    if (isPayoutFunding(transaction)) continue;
    // Stripe records a reserve hold and its release as adjustments over nothing. Booking
    // those would put a 0,00 row on the suspense account and raise a warning about a
    // movement that never happened. Zero amounts of other types stay — a payout of 0,00
    // does occur and still marks a payout run.
    if (
      transaction.type === 'adjustment' &&
      transaction.amount === 0 &&
      transaction.net === 0 &&
      transaction.fee === 0
    ) {
      continue;
    }
    const mapped = mapTransaction(transaction, context);
    rows.push(...mapped.rows);
    warnings.push(...mapped.warnings);
  }

  return { rows, warnings };
}

function mapTransaction(
  transaction: ExpandedBalanceTransaction,
  context: ZahlungenContext,
): MappedTransaction {
  const { accounts, quirks } = context;

  switch (transaction.type) {
    case 'payment':
    case 'charge':
      return mapPayment(transaction, context);

    case 'payment_refund':
    case 'payment_reversal':
    case 'refund':
    case 'refund_failure':
    case 'payment_failure_refund':
      // C11: money handed back to a customer is a real movement. Leaving it out overstates
      // both the revenue and the Stripe balance.
      if (quirks.omitRefunds) return { rows: [], warnings: [] };
      return mapPayment(transaction, context);

    case 'payout':
    case 'payout_cancel':
    case 'payout_failure':
      return mapPayout(transaction, context);

    case 'topup':
    case 'topup_reversal':
      return single(transaction, context, {
        konto: accounts.guthaben,
        gegenkonto: accounts.geldtransit,
        canonicalSign: 1,
        text: buchungstext(transaction.description ?? 'Topup'),
      });

    case 'transfer':
    case 'transfer_cancel':
    case 'transfer_failure':
    case 'transfer_refund':
    case 'connect_collection_transfer':
      // C9: money paid out to a connected account leaves the balance for good. Dropping it
      // leaves the batch short and the Stripe balance unreconcilable.
      if (quirks.omitConnectTransfers) return { rows: [], warnings: [] };
      return mapTransfer(transaction, context);

    case 'application_fee':
    case 'application_fee_refund':
      return mapApplicationFee(transaction, context);

    // A dispute moves money and carries a fee, but whether it ends as a loss, a
    // receivable or a reversal only becomes clear once it is decided. The suspense
    // account keeps it visible until then.
    case 'adjustment':
      return {
        ...single(transaction, context, {
          konto: accounts.klaerung,
          gegenkonto: accounts.guthaben,
          canonicalSign: -1,
          text: buchungstext(transaction.description ?? 'Adjustment'),
        }),
        warnings: [
          `Dispute/adjustment ${transaction.id} booked to suspense account ${accounts.klaerung} — review manually.`,
        ],
      };

    // Everything Stripe charges us: processing and billing fees, currency conversion,
    // tax on those fees, Climate contributions and balance-settled Stripe invoices.
    case 'stripe_fee':
    case 'stripe_fx_fee':
    case 'tax_fee':
    case 'contribution':
    case 'climate_order_purchase':
    case 'climate_order_refund':
    case 'stripe_balance_payment_debit':
    case 'stripe_balance_payment_debit_reversal':
      return single(transaction, context, {
        konto: accounts.gebuehren,
        gegenkonto: accounts.guthaben,
        canonicalSign: -1,
        text: buchungstext(transaction.description ?? 'Stripe fee'),
      });

    // Financing, reserves and obligations: real money movements, but their accounting
    // treatment depends on contracts this tool knows nothing about.
    case 'advance':
    case 'advance_funding':
    case 'anticipation_repayment':
    case 'reserve_transaction':
    case 'reserved_funds':
    case 'obligation_outbound':
    case 'obligation_reversal_inbound':
    case 'payment_unreconciled':
    case 'issuing_authorization_hold':
    case 'issuing_authorization_release':
    case 'issuing_dispute':
    case 'issuing_transaction':
      return {
        ...single(transaction, context, {
          konto: accounts.klaerung,
          gegenkonto: accounts.guthaben,
          canonicalSign: -1,
          text: buchungstext(transaction.description ?? transaction.type),
        }),
        warnings: [
          `Balance transaction ${transaction.id} of type "${transaction.type}" booked to suspense account ${accounts.klaerung} — classify it with your tax advisor.`,
        ],
      };

    default:
      return {
        ...single(transaction, context, {
          konto: accounts.klaerung,
          gegenkonto: accounts.guthaben,
          canonicalSign: -1,
          text: buchungstext(transaction.description ?? transaction.type),
        }),
        warnings: [
          `Unknown balance transaction type "${transaction.type}" (${transaction.id}) booked to suspense account ${accounts.klaerung}.`,
        ],
      };
  }
}

interface SingleBooking {
  konto: string;
  gegenkonto: string;
  /** Sign of `net` in the ordinary case; the opposite sign flips Soll to Haben. */
  canonicalSign: 1 | -1;
  text: string;
  bookingKey?: string;
  belegfeld1?: string;
  beleglink?: string;
}

function single(
  transaction: ExpandedBalanceTransaction,
  context: ZahlungenContext,
  booking: SingleBooking,
): MappedTransaction {
  const row = baseRow(transaction);
  row.Umsatz = formatUmsatz(transaction.net, transaction.currency);
  row['Soll-/Haben-Kennzeichen'] = context.quirks.alwaysDebit
    ? 'S'
    : sollHaben(transaction.net, booking.canonicalSign);
  row.Konto = booking.konto;
  row['Gegenkonto (ohne BU-Schlüssel)'] = booking.gegenkonto;
  row.Buchungstext = booking.text;
  if (booking.bookingKey) row['BU-Schlüssel'] = booking.bookingKey;
  if (booking.belegfeld1) row['Belegfeld 1'] = booking.belegfeld1;
  if (booking.beleglink) row.Beleglink = booking.beleglink;
  return { rows: [row], warnings: [] };
}

/**
 * A payout moves two different amounts, and only an instant payout makes them differ.
 *
 * `amount` is what reaches the bank account, `fee` is what Stripe keeps for paying out
 * early, and `net` is the sum of the two — the amount that actually leaves the Stripe
 * balance. Booking `net` against money-in-transit would carry the fee into an account that
 * has to reconcile against the bank statement, and the statement will only ever show
 * `amount`. So the fee is split off as an expense, which leaves both sides right.
 */
function mapPayout(
  transaction: ExpandedBalanceTransaction,
  context: ZahlungenContext,
): MappedTransaction {
  const { accounts, quirks } = context;
  const rows: BookingRow[] = [];

  const transitRow = baseRow(transaction);
  transitRow.Umsatz = formatUmsatz(transaction.amount, transaction.currency);
  transitRow['Soll-/Haben-Kennzeichen'] = quirks.alwaysDebit
    ? 'S'
    : sollHaben(transaction.amount, -1);
  transitRow.Konto = accounts.geldtransit;
  transitRow['Gegenkonto (ohne BU-Schlüssel)'] = accounts.guthaben;
  transitRow.Buchungstext = payoutText(transaction);
  rows.push(transitRow);

  // C15: without this row the fee never reaches the books and the Stripe balance stays
  // overstated by it.
  if (transaction.fee !== 0 && !quirks.omitPayoutFees) {
    const feeRow = baseRow(transaction);
    feeRow.Umsatz = formatUmsatz(transaction.fee, transaction.currency);
    feeRow['Soll-/Haben-Kennzeichen'] = quirks.alwaysDebit ? 'S' : sollHaben(transaction.fee, 1);
    feeRow.Konto = accounts.gebuehren;
    feeRow['Gegenkonto (ohne BU-Schlüssel)'] = accounts.guthaben;
    if (accounts.buGebuehren) feeRow['BU-Schlüssel'] = accounts.buGebuehren;
    feeRow.Buchungstext = buchungstext(`${feeLabel(transaction)} zu Auszahlung (${transaction.id})`);
    rows.push(feeRow);
  }

  return { rows, warnings: [] };
}

/**
 * A payment produces two records: the fee as an expense, and the gross amount clearing the
 * receivable. Stripe reports the payment net of fees, so booking the gross keeps the
 * receivable balance correct and shows the fee as its own cost.
 */
function mapPayment(
  transaction: ExpandedBalanceTransaction,
  context: ZahlungenContext,
): MappedTransaction {
  const { accounts, quirks, invoiceNumbers, documentGuids } = context;
  const warnings: string[] = [];
  const rows: BookingRow[] = [];

  const invoiceId = context.invoiceIdByTransaction.get(transaction.id) ?? null;
  const invoiceNumber = invoiceId ? invoiceNumbers.get(invoiceId) : undefined;
  const belegfeld1 = invoiceNumber ? truncate(sanitize(invoiceNumber), BELEGFELD1_MAX) : undefined;

  // C17: a payment with no invoice still moved money into the balance. Dropping it leaves
  // the Stripe balance short by that amount and hides the payment from the books entirely.
  if (!invoiceNumber && quirks.omitUnmatchedPayments) return { rows: [], warnings: [] };

  // Without an invoice we cannot tell which receivable is being settled, so the amount
  // goes to the suspense account instead of an arbitrary debtor.
  const counterAccount = invoiceNumber ? accounts.debitor : accounts.klaerung;
  if (!invoiceNumber) {
    warnings.push(
      `Payment ${transaction.id} has no invoice reference — booked to suspense account ${accounts.klaerung}.`,
    );
  }

  const beleglink =
    !quirks.omitPaymentBeleglink && invoiceId && documentGuids.has(invoiceId)
      ? `BEDI "${documentGuids.get(invoiceId)}"`
      : undefined;

  if (transaction.fee !== 0) {
    const feeRow = baseRow(transaction);
    feeRow.Umsatz = formatUmsatz(transaction.fee, transaction.currency);
    feeRow['Soll-/Haben-Kennzeichen'] = quirks.alwaysDebit ? 'S' : sollHaben(transaction.fee, 1);
    feeRow.Konto = accounts.gebuehren;
    feeRow['Gegenkonto (ohne BU-Schlüssel)'] = accounts.guthaben;
    feeRow.Buchungstext = buchungstext(`${feeLabel(transaction)} zu Zahlung (${transaction.id})`);
    // C1: some tools stringify an absent posting key instead of leaving the field empty.
    // Reproduced only under the compatibility profile.
    feeRow['BU-Schlüssel'] = quirks.nullBuKeyOnFeeRows ? 'null' : accounts.buGebuehren || undefined;
    if (belegfeld1) feeRow['Belegfeld 1'] = belegfeld1;
    rows.push(feeRow);
  }

  const paymentRow = baseRow(transaction);
  paymentRow.Umsatz = formatUmsatz(transaction.amount, transaction.currency);
  paymentRow['Soll-/Haben-Kennzeichen'] = quirks.alwaysDebit ? 'S' : sollHaben(transaction.amount, 1);
  paymentRow.Konto = accounts.guthaben;
  paymentRow['Gegenkonto (ohne BU-Schlüssel)'] = counterAccount;
  paymentRow.Buchungstext = buchungstext(`${paymentLabel(transaction)} (${transaction.id})`);
  if (belegfeld1) paymentRow['Belegfeld 1'] = belegfeld1;
  if (beleglink) paymentRow.Beleglink = beleglink;
  rows.push(paymentRow);

  return { rows, warnings };
}

function mapTransfer(
  transaction: ExpandedBalanceTransaction,
  context: ZahlungenContext,
): MappedTransaction {
  const { accounts } = context;
  if (!accounts.transfer) {
    return {
      ...single(transaction, context, {
        konto: accounts.klaerung,
        gegenkonto: accounts.guthaben,
        canonicalSign: -1,
        text: buchungstext(transaction.description ?? 'Transfer'),
      }),
      warnings: [
        `Connect transfer ${transaction.id} booked to suspense account — set KONTO_TRANSFER to post it to a creditor.`,
      ],
    };
  }

  const destination = transferDestination(transaction);
  return single(transaction, context, {
    konto: accounts.transfer,
    gegenkonto: accounts.guthaben,
    canonicalSign: -1,
    text: buchungstext(
      destination ? `Transfer an ${destination} (${transaction.id})` : `Transfer (${transaction.id})`,
    ),
  });
}

function mapApplicationFee(
  transaction: ExpandedBalanceTransaction,
  context: ZahlungenContext,
): MappedTransaction {
  const { accounts } = context;
  if (!accounts.erloesApplicationFees) {
    return {
      ...single(transaction, context, {
        konto: accounts.guthaben,
        gegenkonto: accounts.klaerung,
        canonicalSign: 1,
        text: buchungstext(transaction.description ?? 'Application fee'),
      }),
      warnings: [
        `Application fee ${transaction.id} booked to suspense account — set ERLOES_APPLICATION_FEES to post it as revenue.`,
      ],
    };
  }

  return single(transaction, context, {
    konto: accounts.guthaben,
    gegenkonto: accounts.erloesApplicationFees,
    canonicalSign: 1,
    text: buchungstext(transaction.description ?? 'Application fee'),
    bookingKey: accounts.buApplicationFees || undefined,
  });
}

/** Fields every record shares. */
function baseRow(transaction: ExpandedBalanceTransaction): BookingRow {
  return {
    Belegdatum: formatBelegdatum(fromUnix(transaction.created)),
    'Zusatzinformation - Art 1': 'Transaktions-ID',
    'Zusatzinformation - Inhalt 1': transaction.id,
    Festschreibung: '0',
  };
}

/**
 * `S` debits `Konto`. A transaction whose sign is opposite to the ordinary case is a
 * reversal and is booked the other way round, keeping the account pair intact so tax
 * automation on the accounts still applies.
 */
function sollHaben(amount: number, canonicalSign: 1 | -1): 'S' | 'H' {
  if (amount === 0) return 'S';
  return Math.sign(amount) === canonicalSign ? 'S' : 'H';
}

/**
 * The fee label comes from the first fee detail, which names the party that charged it
 * ("Stripe processing fees", "PayPal fees"). The booked amount is always the total of all
 * details — a PayPal payment carries both a passthrough fee and a Stripe fee.
 */
function feeLabel(transaction: ExpandedBalanceTransaction): string {
  return transaction.fee_details?.[0]?.description ?? 'Gebühren';
}

function paymentLabel(transaction: ExpandedBalanceTransaction): string {
  const isRefund = transaction.amount < 0;
  return isRefund ? 'Rückerstattung' : 'Zahlung';
}

function payoutText(transaction: ExpandedBalanceTransaction): string {
  const source = transaction.source;
  const description =
    source && typeof source !== 'string' && 'description' in source
      ? ((source as Stripe.Payout).description ?? null)
      : null;
  const label = transaction.type === 'payout' ? 'Auszahlung' : 'Auszahlung storniert';
  return buchungstext(`${label} (${description ?? 'STRIPE PAYOUT'})`);
}

function transferDestination(transaction: ExpandedBalanceTransaction): string | null {
  const source = transaction.source;
  if (!source || typeof source === 'string') return null;
  if ('destination' in source) {
    const destination = (source as Stripe.Transfer).destination;
    return typeof destination === 'string' ? destination : (destination?.id ?? null);
  }
  return null;
}
