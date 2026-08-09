/**
 * Loads and validates configuration from the environment.
 *
 * Multi-account works by prefixing: `STRIPE_ACCOUNTS=main,shop` looks for `MAIN_*` and
 * `SHOP_*` variables. With `STRIPE_ACCOUNTS` unset the unprefixed names are used, which
 * keeps single-account setups simple.
 */

import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';
import { DEFAULT_BRANDING, quirksFor } from './profiles.js';
import type { AccountConfig, AccountsConfig, Config, DatevConfig, ExportProfile, MailConfig } from './types.js';

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

/** A general-ledger account number: digits only, at most 9 places. */
const ledgerAccount = z
  .string()
  .regex(/^\d{1,9}$/, 'must be a number without separators');

/** Posting keys (Buchungsschlüssel) are one or two digits. */
const bookingKey = z.string().regex(/^\d{0,2}$/, 'must be at most two digits');

const profileSchema = z.enum(['strict', 'compat']);

export interface LoadOptions {
  /** Overrides `EXPORT_PROFILE`. */
  profile?: ExportProfile;
  /** Overrides `EXPORT_OUT_DIR`. */
  outDir?: string;
  /** Restricts the run to a single account key. */
  account?: string;
  /** Forces mailing off regardless of `MAIL_ENABLED`. */
  noMail?: boolean;
  /** Path to a `.env` file; defaults to the one in the working directory. */
  envFile?: string;
  /** Environment to read from. Injected in tests. */
  env?: NodeJS.ProcessEnv;
}

export function loadConfig(options: LoadOptions = {}): Config {
  // `quiet` keeps dotenv's banner out of stdout, which otherwise corrupts JSON log output.
  if (!options.env) loadDotenv({ quiet: true, ...(options.envFile ? { path: options.envFile } : {}) });
  const env = options.env ?? process.env;

  const profile = options.profile ?? parseProfile(env.EXPORT_PROFILE);
  const accountNames = parseAccountNames(env.STRIPE_ACCOUNTS);

  const selected = options.account
    ? accountNames.filter((name) => name.toLowerCase() === options.account!.toLowerCase())
    : accountNames;

  if (options.account && selected.length === 0) {
    throw new ConfigError(
      `Unknown account "${options.account}". Configured: ${accountNames.join(', ') || '(none)'}`,
    );
  }

  const accounts = selected.map((name) => readAccount(env, name));
  if (accounts.length === 0) {
    throw new ConfigError(
      'No Stripe account configured. Run `stripe-jack init`, or set STRIPE_API_SEC_KEY.',
    );
  }

  // Two accounts sharing a key is a copy-paste slip, and a quiet one: the export would
  // succeed and book one Stripe account's transactions onto the other's ledger accounts,
  // under the other's file name.
  const byKey = new Map<string, string[]>();
  for (const account of accounts) {
    byKey.set(account.apiKey, [...(byKey.get(account.apiKey) ?? []), account.name]);
  }
  for (const [, names] of byKey) {
    if (names.length > 1) {
      throw new ConfigError(
        `Accounts ${names.join(' and ')} are configured with the same Stripe key. ` +
          'Each account needs the key of its own Stripe account.',
      );
    }
  }

  return {
    accounts,
    outDir: options.outDir ?? env.EXPORT_OUT_DIR ?? './out',
    profile,
    quirks: quirksFor(profile),
    mail: readMail(env, options.noMail === true),
    logFormat: parseLogFormat(env.EXPORT_LOG_FORMAT),
    logLevel: parseLogLevel(env.EXPORT_LOG_LEVEL),
  };
}

/**
 * `STRIPE_ACCOUNTS=main,shop` -> `['main', 'shop']`.
 * Unset means a single unnamed account read from unprefixed variables.
 */
function parseAccountNames(raw: string | undefined): string[] {
  const names = (raw ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  return names.length > 0 ? names : [''];
}

function readAccount(env: NodeJS.ProcessEnv, name: string): AccountConfig {
  const prefix = name ? `${name.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_` : '';
  const label = name || 'default';
  const get = (key: string): string | undefined => {
    const value = env[`${prefix}${key}`];
    return value === undefined || value === '' ? undefined : value;
  };

  const apiKey = get('STRIPE_API_SEC_KEY');
  if (!apiKey) {
    throw new ConfigError(`Missing ${prefix}STRIPE_API_SEC_KEY for account "${label}"`);
  }
  if (!/^(sk|rk)_(live|test)_/.test(apiKey)) {
    throw new ConfigError(
      `${prefix}STRIPE_API_SEC_KEY for account "${label}" is not a Stripe secret key`,
    );
  }

  const branding = DEFAULT_BRANDING;

  const datev: DatevConfig = validate(label, 'DATEV settings', {
    berater: required(get('DATEV_BERATER'), `${prefix}DATEV_BERATER`, label),
    mandant: required(get('DATEV_MANDANT'), `${prefix}DATEV_MANDANT`, label),
    sachkontenlaenge: Number(get('DATEV_SACHKONTENLAENGE') ?? '4'),
    wirtschaftsjahrBeginn: get('DATEV_WJ_BEGINN') ?? '0101',
    skr: get('EXTF_SKR') ?? branding.skr,
    bezeichnung: get('EXTF_BEZEICHNUNG') ?? branding.bezeichnung,
    diktat: get('EXTF_DIKTAT') ?? branding.diktat,
    anwendung: get('EXTF_ANWENDUNG') ?? branding.anwendung,
    bediMandant: get('BEDI_MANDANT') ?? branding.bediMandant,
  }, datevSchema);

  const accounts: AccountsConfig = validate(label, 'account numbers', {
    debitor: required(get('KONTO_DEBITOR'), `${prefix}KONTO_DEBITOR`, label),
    gebuehren: required(get('KONTO_GEBUEHREN'), `${prefix}KONTO_GEBUEHREN`, label),
    buGebuehren: get('BU_GEBUEHREN') ?? '',
    geldtransit: required(get('KONTO_GELDTRANSIT'), `${prefix}KONTO_GELDTRANSIT`, label),
    guthaben: required(get('KONTO_GUTHABEN'), `${prefix}KONTO_GUTHABEN`, label),
    klaerung: required(get('KONTO_KLAERUNG'), `${prefix}KONTO_KLAERUNG`, label),
    erloesRegel: required(get('ERLOES_REGEL'), `${prefix}ERLOES_REGEL`, label),
    buRegel: get('BU_REGEL') ?? '',
    erloesErmaessigt: get('ERLOES_ERMAESSIGT') ?? '',
    buErmaessigt: get('BU_ERMAESSIGT') ?? '',
    erloesStandard: get('ERLOES_STANDARD') ?? '',
    erloesReverseChargeEu: get('ERLOES_REVERSE_CHARGE_EU') ?? '',
    erloesDrittland: get('ERLOES_DRITTLAND') ?? '',
    erloesEuRegel: get('ERLOES_EU_REGEL') ?? '',
    buEuRegel: get('BU_EU_REGEL') ?? '',
    erloesEuErmaessigt: get('ERLOES_EU_ERMAESSIGT') ?? '',
    buEuErmaessigt: get('BU_EU_ERMAESSIGT') ?? '',
    erloesEuOss: get('ERLOES_EU_OSS') ?? '',
    buEuOss: get('BU_EU_OSS') ?? '',
    transfer: get('KONTO_TRANSFER') ?? '',
    erloesApplicationFees: get('ERLOES_APPLICATION_FEES') ?? '',
    buApplicationFees: get('BU_APPLICATION_FEES') ?? '',
  }, accountsSchema);

  // A receivables account outside this range would be posted as a general-ledger account
  // by DATEV, silently detaching every payment from its customer.
  const debitorNumber = Number(accounts.debitor);
  if (debitorNumber < 10000 || debitorNumber > 69999) {
    throw new ConfigError(
      `${prefix}KONTO_DEBITOR must be between 10000 and 69999 (receivables), got ${accounts.debitor}`,
    );
  }

  return {
    name: label,
    apiKey,
    clientId: get('CLIENT_ID') ?? null,
    datev,
    accounts,
    mailTo: (get('MAIL_TO') ?? '')
      .split(',')
      .map((address) => address.trim())
      .filter(Boolean),
  };
}

const datevSchema = z.object({
  berater: z.string().regex(/^\d{1,7}$/, 'must be a number with up to 7 digits'),
  mandant: z.string().regex(/^\d{1,5}$/, 'must be a number with up to 5 digits'),
  sachkontenlaenge: z.number().int().min(4).max(9),
  wirtschaftsjahrBeginn: z
    .string()
    .regex(/^(\d{4}|\d{8})$/, 'must be DDMM, or YYYYMMDD to pin a fixed date'),
  skr: z.string().regex(/^\d{2}$/, 'must be two digits, e.g. 03 or 04'),
  bezeichnung: z.string().min(1).max(30),
  diktat: z.string().max(2),
  anwendung: z.string().max(16),
  bediMandant: z.string().min(1),
});

const accountsSchema = z.object({
  debitor: ledgerAccount,
  gebuehren: ledgerAccount,
  buGebuehren: bookingKey,
  geldtransit: ledgerAccount,
  guthaben: ledgerAccount,
  klaerung: ledgerAccount,
  erloesRegel: ledgerAccount,
  buRegel: bookingKey,
  erloesErmaessigt: ledgerAccount.or(z.literal('')),
  buErmaessigt: bookingKey,
  erloesStandard: ledgerAccount.or(z.literal('')),
  erloesReverseChargeEu: ledgerAccount.or(z.literal('')),
  erloesDrittland: ledgerAccount.or(z.literal('')),
  erloesEuRegel: ledgerAccount.or(z.literal('')),
  buEuRegel: bookingKey,
  erloesEuErmaessigt: ledgerAccount.or(z.literal('')),
  buEuErmaessigt: bookingKey,
  erloesEuOss: ledgerAccount.or(z.literal('')),
  buEuOss: bookingKey,
  transfer: ledgerAccount.or(z.literal('')),
  erloesApplicationFees: ledgerAccount.or(z.literal('')),
  buApplicationFees: bookingKey,
});

function validate<T>(account: string, what: string, value: unknown, schema: z.ZodType<T>): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issues = result.error.issues
    .map((issue) => `  ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('\n');
  throw new ConfigError(`Invalid ${what} for account "${account}":\n${issues}`);
}

function required(value: string | undefined, name: string, account: string): string {
  if (value === undefined) throw new ConfigError(`Missing ${name} for account "${account}"`);
  return value;
}

function readMail(env: NodeJS.ProcessEnv, forceOff: boolean): MailConfig {
  const enabled = !forceOff && parseBoolean(env.MAIL_ENABLED, false);
  const port = Number(env.MAIL_SMTP_PORT ?? '587');
  const config: MailConfig = {
    enabled,
    host: env.MAIL_SMTP_HOST ?? '',
    port: Number.isFinite(port) ? port : 587,
    // Port 465 is implicit TLS; everything else starts plain and upgrades via STARTTLS.
    secure: parseBoolean(env.MAIL_SMTP_SECURE, port === 465),
    // Without this a server that does not offer STARTTLS would receive the credentials and
    // the export in the clear. Turn it off only for a relay on the same machine.
    requireTls: parseBoolean(env.MAIL_SMTP_REQUIRE_TLS, true),
    user: env.MAIL_SMTP_USER || null,
    pass: env.MAIL_SMTP_PASS || null,
    from: env.MAIL_FROM ?? '',
    subjectTemplate: env.MAIL_SUBJECT_TEMPLATE ?? 'DATEV-Export {account} {month}',
  };

  if (config.enabled && !config.host) {
    throw new ConfigError('MAIL_ENABLED is true but MAIL_SMTP_HOST is not set');
  }
  if (config.enabled && !config.from) {
    throw new ConfigError('MAIL_ENABLED is true but MAIL_FROM is not set');
  }
  return config;
}

function parseProfile(raw: string | undefined): ExportProfile {
  if (!raw) return 'strict';
  const result = profileSchema.safeParse(raw);
  if (!result.success) {
    throw new ConfigError(`Invalid EXPORT_PROFILE "${raw}". Use "strict" or "compat".`);
  }
  return result.data;
}

function parseLogFormat(raw: string | undefined): 'auto' | 'json' | 'pretty' {
  if (raw === 'json' || raw === 'pretty' || raw === 'auto') return raw;
  return 'auto';
}

function parseLogLevel(raw: string | undefined): 'debug' | 'info' | 'warn' | 'error' {
  if (raw === 'debug' || raw === 'info' || raw === 'warn' || raw === 'error') return raw;
  return 'info';
}

function parseBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw.toLowerCase());
}
