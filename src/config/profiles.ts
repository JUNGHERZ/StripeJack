/**
 * Export profiles.
 *
 * `strict` books according to German accounting practice. `compat` reproduces conventions
 * of older export tools, so that a migration month looks unchanged to the tax firm and a
 * generated file can be diffed against an existing reference export.
 *
 * See `docs/compatibility.md` for what each flag does and why.
 */

import type { ExportProfile, QuirkFlags } from './types.js';

const STRICT: QuirkFlags = {
  nullBuKeyOnFeeRows: false,
  addressOnlyRevenueAccount: false,
  duplicateInvoiceDocuments: false,
  omitPaymentBeleglink: false,
  omitInvoiceDueDate: false,
  alwaysDebit: false,
  incomeGroupsByProductId: false,
  incomePaidInvoicesOnly: false,
  omitConnectTransfers: false,
  reverseVoidBySwappingAccounts: false,
  omitRefunds: false,
  merchantCountryInText: false,
  collapseClosedDeferrals: false,
  incomeIgnoresCredits: false,
  omitPayoutFees: false,
  omitCreditNotes: false,
  omitUnmatchedPayments: false,
};

const COMPAT: QuirkFlags = {
  nullBuKeyOnFeeRows: true,
  addressOnlyRevenueAccount: true,
  duplicateInvoiceDocuments: true,
  omitPaymentBeleglink: true,
  omitInvoiceDueDate: true,
  alwaysDebit: true,
  incomeGroupsByProductId: true,
  incomePaidInvoicesOnly: true,
  omitConnectTransfers: true,
  reverseVoidBySwappingAccounts: true,
  omitRefunds: true,
  merchantCountryInText: true,
  collapseClosedDeferrals: true,
  incomeIgnoresCredits: true,
  omitPayoutFees: true,
  omitCreditNotes: true,
  omitUnmatchedPayments: true,
};

export function quirksFor(profile: ExportProfile): QuirkFlags {
  return profile === 'compat' ? { ...COMPAT } : { ...STRICT };
}

export const EXPORT_PROFILES: ExportProfile[] = ['strict', 'compat'];

/**
 * Defaults for the fields that identify the generating application inside the export.
 *
 * These are the same in both profiles. Matching an existing reference export means
 * matching its labels too, but those belong to whoever produced it — set them through
 * `*_EXTF_BEZEICHNUNG`, `*_EXTF_DIKTAT`, `*_EXTF_ANWENDUNG` and `*_BEDI_MANDANT` for the
 * migration month rather than shipping someone else's product name in this package.
 */
export const DEFAULT_BRANDING = {
  bezeichnung: 'StripeJack Stripe to DATEV',
  diktat: 'SJ',
  anwendung: 'StripeJack',
  bediMandant: 'StripeJack',
  skr: '04',
} as const;
