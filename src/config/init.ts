/**
 * Interactive setup.
 *
 * Writes a `.env` by asking for the values that cannot be guessed and defaulting the rest
 * from the chosen chart of accounts. The result is validated before it is written, so the
 * first `stripe-jack export` does not fail on a typo made twenty questions ago.
 */

import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import type { Readable, Writable } from 'node:stream';
import { loadConfig } from './env.js';

/**
 * Account numbers that differ between the two common German charts of accounts.
 *
 * These are the conventional accounts for each purpose, not a recommendation — the letter
 * of the tax firm wins whenever it says something else.
 */
const CHART_DEFAULTS = {
  '04': {
    KONTO_DEBITOR: '10004',
    KONTO_GEBUEHREN: '6855',
    KONTO_GELDTRANSIT: '1461',
    KONTO_GUTHABEN: '1810',
    KONTO_KLAERUNG: '1370',
    ERLOES_REGEL: '4400',
    ERLOES_ERMAESSIGT: '4300',
    ERLOES_REVERSE_CHARGE_EU: '4336',
    ERLOES_DRITTLAND: '4338',
    ERLOES_EU_REGEL: '4316',
    ERLOES_EU_ERMAESSIGT: '4311',
    ERLOES_EU_OSS: '4331',
  },
  '03': {
    KONTO_DEBITOR: '10004',
    KONTO_GEBUEHREN: '4970',
    KONTO_GELDTRANSIT: '1361',
    KONTO_GUTHABEN: '1210',
    KONTO_KLAERUNG: '1590',
    ERLOES_REGEL: '8400',
    ERLOES_ERMAESSIGT: '8300',
    ERLOES_REVERSE_CHARGE_EU: '8336',
    ERLOES_DRITTLAND: '8338',
    ERLOES_EU_REGEL: '8316',
    ERLOES_EU_ERMAESSIGT: '8311',
    ERLOES_EU_OSS: '8331',
  },
} as const;

export interface InitOptions {
  /** Where to write. Defaults to `.env` in the working directory. */
  path?: string;
  /** Overwrite an existing file. */
  force?: boolean;
  /** Streams to talk over. Injected in tests; defaults to the process streams. */
  input?: Readable;
  output?: Writable;
}

export interface InitResult {
  path: string;
  /** The resolved variables, for callers that want to report or re-check them. */
  values: Record<string, string>;
}

export async function runInit(options: InitOptions = {}): Promise<InitResult> {
  const path = options.path ?? '.env';

  if (existsSync(path) && !options.force) {
    throw new Error(
      `${path} already exists. Edit it directly, or pass --force to replace it (the current file is overwritten, not merged).`,
    );
  }

  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const write = (text: string): void => void output.write(text);
  const rl = createInterface({ input, output });
  // Reading through the async iterator rather than `rl.question` applies backpressure to
  // the input stream. With piped input every line arrives in a single chunk, and
  // `question` would drop all but the first — this way the answers can also be scripted.
  const lines = rl[Symbol.asyncIterator]();
  const values: Record<string, string> = {};

  const prompt = async (text: string): Promise<string> => {
    write(text);
    const { value, done } = await lines.next();
    if (done) throw new Error('Input ended before setup was complete — nothing was written.');
    return String(value).trim();
  };

  const ask = async (question: string, fallback?: string): Promise<string> => {
    const suffix = fallback ? ` [${fallback}]` : '';
    const answer = await prompt(`${question}${suffix}: `);
    return answer || fallback || '';
  };

  const askRequired = async (question: string, validate?: (value: string) => string | null): Promise<string> => {
    for (;;) {
      const answer = await prompt(`${question}: `);
      if (!answer) {
        write('  Required.\n');
        continue;
      }
      const problem = validate?.(answer);
      if (problem) {
        write(`  ${problem}\n`);
        continue;
      }
      return answer;
    }
  };

  const askYesNo = async (question: string, fallback: boolean): Promise<boolean> => {
    const answer = (await prompt(`${question} [${fallback ? 'Y/n' : 'y/N'}]: `)).toLowerCase();
    if (!answer) return fallback;
    return ['y', 'yes', 'j', 'ja', '1', 'true'].includes(answer);
  };

  try {
    write(
      [
        '',
        'StripeJack setup',
        '',
        'The account numbers come from the letter of your tax firm. Where you are unsure,',
        'press Enter to accept the conventional value and confirm it with them later.',
        '',
      ].join('\n'),
    );

    write('\nStripe\n');
    values.STRIPE_API_SEC_KEY = await askRequired(
      '  Secret key (sk_live_… or a restricted rk_live_…)',
      (value) => (/^(sk|rk)_(live|test)_/.test(value) ? null : 'Does not look like a Stripe secret key.'),
    );

    write('\nDATEV master data\n');
    values.DATEV_BERATER = await askRequired('  Beraternummer', digits(7));
    values.DATEV_MANDANT = await askRequired('  Mandantennummer', digits(5));
    values.DATEV_SACHKONTENLAENGE = await ask('  Länge der Sachkontonummern', '4');

    const skr = await ask('  Kontenrahmen (03 or 04)', '04');
    const chart = skr === '03' ? CHART_DEFAULTS['03'] : CHART_DEFAULTS['04'];
    values.EXTF_SKR = skr === '03' ? '03' : '04';

    write('\nCore accounts\n');
    values.KONTO_DEBITOR = await askRequired('  Debitorenkonto (10000–69999)', (value) => {
      const problem = digits(9)(value);
      if (problem) return problem;
      const number = Number(value);
      return number >= 10000 && number <= 69999
        ? null
        : 'Must be between 10000 and 69999 — otherwise DATEV books it as a general-ledger account.';
    });
    values.KONTO_GEBUEHREN = await ask('  Gebührenkonto (Stripe/PSP)', chart.KONTO_GEBUEHREN);
    values.KONTO_GELDTRANSIT = await ask('  Geldtransitkonto', chart.KONTO_GELDTRANSIT);
    values.KONTO_GUTHABEN = await ask('  Guthabenkonto Stripe', chart.KONTO_GUTHABEN);
    values.KONTO_KLAERUNG = await ask('  Klärungskonto', chart.KONTO_KLAERUNG);

    write('\nRevenue accounts (domestic)\n');
    values.ERLOES_REGEL = await ask('  Erlöskonto Regelsteuersatz', chart.ERLOES_REGEL);
    values.ERLOES_ERMAESSIGT = await ask('  Erlöskonto ermäßigter Steuersatz', chart.ERLOES_ERMAESSIGT);

    if (await askYesNo('\nDo you sell to other EU countries or outside the EU?', false)) {
      values.ERLOES_REVERSE_CHARGE_EU = await ask('  Erlöskonto Reverse Charge (EU)', chart.ERLOES_REVERSE_CHARGE_EU);
      values.ERLOES_DRITTLAND = await ask('  Erlöskonto Drittland', chart.ERLOES_DRITTLAND);
      values.ERLOES_EU_REGEL = await ask('  EU-Erlöse Regelsteuersatz', chart.ERLOES_EU_REGEL);
      values.ERLOES_EU_ERMAESSIGT = await ask('  EU-Erlöse ermäßigter Steuersatz', chart.ERLOES_EU_ERMAESSIGT);
      values.ERLOES_EU_OSS = await ask('  Erlöskonto EU-OSS', chart.ERLOES_EU_OSS);
    }

    write('\nOutput\n');
    values.EXPORT_OUT_DIR = await ask('  Output directory', './out');

    if (await askYesNo('\nMail the finished export to your tax firm?', false)) {
      values.MAIL_ENABLED = 'true';
      values.MAIL_SMTP_HOST = await askRequired('  SMTP host');
      values.MAIL_SMTP_PORT = await ask('  SMTP port', '587');
      values.MAIL_SMTP_USER = await ask('  SMTP user (blank for none)');
      values.MAIL_SMTP_PASS = await ask('  SMTP password (blank for none)');
      values.MAIL_FROM = await askRequired('  From address');
      values.MAIL_TO = await askRequired('  Recipient (comma-separated for several)');
    }
  } finally {
    rl.close();
  }

  const contents = render(values);

  // Validate before writing, so a rejected value is reported while the answers are still
  // on screen rather than on the next run.
  loadConfig({ env: { ...values }, noMail: true });

  await writeFile(path, contents, { mode: 0o600 });
  return { path, values };
}

/** Renders the answers as a commented `.env`. */
function render(values: Record<string, string>): string {
  const section = (title: string, keys: string[]): string[] => {
    const present = keys.filter((key) => values[key] !== undefined);
    if (present.length === 0) return [];
    return ['', `# --- ${title} ---`, ...present.map((key) => `${key}=${values[key]}`)];
  };

  return [
    '# StripeJack configuration — written by `stripe-jack init`.',
    '# Holds a live Stripe key: keep it out of version control and off shared drives.',
    '# Full reference: docs/configuration.md',
    ...section('Stripe', ['STRIPE_API_SEC_KEY']),
    ...section('DATEV master data', [
      'DATEV_BERATER',
      'DATEV_MANDANT',
      'DATEV_SACHKONTENLAENGE',
      'EXTF_SKR',
    ]),
    ...section('Core accounts', [
      'KONTO_DEBITOR',
      'KONTO_GEBUEHREN',
      'KONTO_GELDTRANSIT',
      'KONTO_GUTHABEN',
      'KONTO_KLAERUNG',
    ]),
    ...section('Revenue accounts', [
      'ERLOES_REGEL',
      'ERLOES_ERMAESSIGT',
      'ERLOES_REVERSE_CHARGE_EU',
      'ERLOES_DRITTLAND',
      'ERLOES_EU_REGEL',
      'ERLOES_EU_ERMAESSIGT',
      'ERLOES_EU_OSS',
    ]),
    ...section('Output', ['EXPORT_OUT_DIR']),
    ...section('Mail', [
      'MAIL_ENABLED',
      'MAIL_SMTP_HOST',
      'MAIL_SMTP_PORT',
      'MAIL_SMTP_USER',
      'MAIL_SMTP_PASS',
      'MAIL_FROM',
      'MAIL_TO',
    ]),
    '',
  ].join('\n');
}

function digits(max: number): (value: string) => string | null {
  return (value) =>
    new RegExp(`^\\d{1,${max}}$`).test(value) ? null : `Must be a number with up to ${max} digits.`;
}
