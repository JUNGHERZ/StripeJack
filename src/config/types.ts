/**
 * Configuration shapes shared across the codebase.
 */

/**
 * Behavioural profile.
 *
 * `strict` books according to German accounting practice. `compat` follows conventions
 * found in older export tools, so a migration month looks unchanged to the tax firm and a
 * generated file can be compared against an existing reference export.
 * See `docs/compatibility.md`.
 */
export type ExportProfile = 'strict' | 'compat';

/** The individual switches bundled by {@link ExportProfile}. */
export interface QuirkFlags {
  /** C1: write the literal string `null` into `BU-Schlüssel` on payment fee rows. */
  nullBuKeyOnFeeRows: boolean;
  /** C2: derive the revenue account from the billing address alone, falling back to EU-OSS. */
  addressOnlyRevenueAccount: boolean;
  /** C3: attach a separate copy of the invoice PDF per booking instead of sharing one. */
  duplicateInvoiceDocuments: boolean;
  /** C4: omit `Beleglink` from the payments file even though the PDFs ship with it. */
  omitPaymentBeleglink: boolean;
  /** C5: leave the invoice due date out of the `Fälligkeit` column. */
  omitInvoiceDueDate: boolean;
  /** C6: write every payment record on the debit side, whichever way the money moved. */
  alwaysDebit: boolean;
  /** C7: aggregate income by product id alone, labelled with the first line seen. */
  incomeGroupsByProductId: boolean;
  /** C8: count only paid invoices as income, ignoring finalised but open ones. */
  incomePaidInvoicesOnly: boolean;
  /** C9: leave transfers to connected accounts out of the batch entirely. */
  omitConnectTransfers: boolean;
  /** C10: reverse a voided invoice by swapping the accounts instead of flipping Soll/Haben. */
  reverseVoidBySwappingAccounts: boolean;
  /** C11: drop refunds from the batch instead of booking them. */
  omitRefunds: boolean;
  /** C12: name the merchant's own country in the posting text, never the customer's. */
  merchantCountryInText: boolean;
  /** C13: reduce a deferral that has fully unwound to a single figure in its first month. */
  collapseClosedDeferrals: boolean;
  /** C14: count only positive amounts as income, ignoring credits of every kind. */
  incomeIgnoresCredits: boolean;
  /** C15: leave the fee of an instant payout unbooked. */
  omitPayoutFees: boolean;
  /** C16: leave credit notes out of the invoice batch. */
  omitCreditNotes: boolean;
  /** C17: drop a payment that cannot be matched to an invoice instead of booking it. */
  omitUnmatchedPayments: boolean;
}

/** Chart-of-accounts settings, taken from the letter of the tax firm. */
export interface AccountsConfig {
  /** Receivables account (Debitor), 10000–69999. */
  debitor: string;
  /** Expense account for Stripe/PSP fees. */
  gebuehren: string;
  buGebuehren: string;
  /** Money in transit — funds on the way from Stripe to the bank account. */
  geldtransit: string;
  /** The Stripe balance itself. */
  guthaben: string;
  /** Suspense account for anything that cannot be classified. */
  klaerung: string;

  erloesRegel: string;
  buRegel: string;
  erloesErmaessigt: string;
  buErmaessigt: string;
  /** Fallback revenue account for providers that report no tax data. */
  erloesStandard: string;

  erloesReverseChargeEu: string;
  erloesDrittland: string;
  erloesEuRegel: string;
  buEuRegel: string;
  erloesEuErmaessigt: string;
  buEuErmaessigt: string;
  erloesEuOss: string;
  buEuOss: string;

  /** Connect: creditor account used for transfers to connected accounts. */
  transfer: string;
  /** Connect: revenue account for application fees collected by the platform. */
  erloesApplicationFees: string;
  buApplicationFees: string;
}

/** Values that end up in the EXTF header line. */
export interface DatevConfig {
  berater: string;
  mandant: string;
  /** Length of the general-ledger account numbers (4 in the reference export). */
  sachkontenlaenge: number;
  /** Start of the fiscal year: `DDMM` paired with the period's year, or a fixed `YYYYMMDD`. */
  wirtschaftsjahrBeginn: string;
  /** Chart of accounts identifier written into header field 27. */
  skr: string;
  /** Header field 17. */
  bezeichnung: string;
  /** Header field 18, the dictation shorthand. */
  diktat: string;
  /** Header field 31, the generating application. */
  anwendung: string;
  /** Repository level 1 in the BEDI `document.xml`. */
  bediMandant: string;
}

/** Everything needed to export one Stripe account. */
export interface AccountConfig {
  /** Key used on the CLI and as the env prefix, e.g. `main`. */
  name: string;
  apiKey: string;
  /** Optional identifier embedded in the export file names. Defaults to the Stripe account id. */
  clientId: string | null;
  datev: DatevConfig;
  accounts: AccountsConfig;
  /** Recipient for the export mail, if mailing is enabled. */
  mailTo: string[];
}

/** SMTP settings, shared by all accounts. */
export interface MailConfig {
  enabled: boolean;
  host: string;
  port: number;
  secure: boolean;
  /** Refuse to send unencrypted when the connection starts in the clear. */
  requireTls: boolean;
  user: string | null;
  pass: string | null;
  from: string;
  subjectTemplate: string;
}

/** The fully resolved configuration for a run. */
export interface Config {
  accounts: AccountConfig[];
  outDir: string;
  profile: ExportProfile;
  quirks: QuirkFlags;
  mail: MailConfig;
  logFormat: 'auto' | 'json' | 'pretty';
  logLevel: 'debug' | 'info' | 'warn' | 'error';
}
