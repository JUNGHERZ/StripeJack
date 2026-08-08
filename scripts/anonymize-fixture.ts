/**
 * Builds the committable test fixture from the private reference material.
 *
 * The reference archive and the live Stripe data both contain real customer names,
 * addresses and identifiers, so neither can go into a public repository. This script
 * derives an anonymised twin of both: every sensitive string is replaced by a pseudonym
 * **of the same length**, applied identically to the Stripe data and to the reference
 * CSVs.
 *
 * Keeping lengths intact matters — the 60-character truncation of `Buchungstext` is part
 * of the format, and a shorter pseudonym would quietly hide a truncation bug.
 *
 * Usage:
 *   npx tsx scripts/anonymize-fixture.ts --month 2026-07 \
 *     --reference test/fixtures/real/DATEV_Stripe_..._2026-07.zip
 */

import AdmZip from 'adm-zip';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { loadConfig } from '../src/config/env.js';
import { createStripeClient } from '../src/stripe/client.js';
import { fetchAll } from '../src/stripe/fetch.js';
import { periodFromMonth } from '../src/util/date.js';
import { Logger } from '../src/util/logger.js';

loadDotenv({ quiet: true });

/**
 * Stripe object ids, matched by their documented prefixes.
 *
 * A generic `word_token` pattern is not usable here: JSON keys such as
 * `customer_shipping` or `statement_descriptor` have exactly that shape and would be
 * rewritten into gibberish, silently dropping fields from the fixture.
 */
const STRIPE_ID_PREFIXES = [
  'acct', 'ba', 'btok', 'card', 'ch', 'cn', 'cs', 'cus', 'di', 'dp', 'du', 'evt', 'fee',
  'ii', 'il', 'in', 'ipi', 'iv', 'link', 'nvc', 'or', 'pi', 'plan', 'pm', 'po', 'price',
  'prod', 'py', 'pyr', 're', 'req', 'rk', 'seti', 'sh', 'si', 'sk', 'sli', 'sub', 'tok',
  'topup', 'tr', 'trr', 'txi', 'txn', 'txr',
];

const STRIPE_ID_SOURCE = `(?:${STRIPE_ID_PREFIXES.join('|')})_[A-Za-z0-9]{8,}`;
const STRIPE_ID = new RegExp(`^${STRIPE_ID_SOURCE}$`);

const ALNUM = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const DIGITS = '0123456789';


const args = parseArgs(process.argv.slice(2));
const month = args.month ?? '2026-07';
const outDir = join('test', 'fixtures', 'anonymized', month);

const log = new Logger({ format: 'pretty' });
const config = loadConfig({ noMail: true });
const account = config.accounts[0];
if (!account) throw new Error('No account configured');

const period = periodFromMonth(month);
const data = await fetchAll(createStripeClient(account.apiKey), period, log);

// ---------------------------------------------------------------------------
// Collect the strings that must not survive into the repository.
// ---------------------------------------------------------------------------

const replacements = new Map<string, string>();

/** Registers a same-length pseudonym for `value`, derived deterministically from it. */
function register(value: string | null | undefined, kind: Kind): void {
  if (!value || replacements.has(value)) return;
  const replacement = pseudonym(value, kind);
  replacements.set(value, replacement);

  // A name can reach the CSV truncated at 60 characters, in which case the full string
  // never matches. Pseudonyms are generated per character, so every prefix maps to the
  // corresponding prefix of the replacement.
  if (kind === 'name' || kind === 'address') {
    for (let length = value.length - 1; length >= 6; length--) {
      const prefix = value.slice(0, length);
      if (!replacements.has(prefix)) replacements.set(prefix, replacement.slice(0, length));
    }
    // Statement descriptors repeat the merchant name in upper case.
    for (const variant of [value.toUpperCase(), value.toLowerCase()]) {
      if (variant !== value && !replacements.has(variant)) {
        replacements.set(variant, variant === value.toUpperCase() ? replacement.toUpperCase() : replacement.toLowerCase());
      }
    }
  }
}

type Kind = 'id' | 'name' | 'address' | 'email' | 'taxid' | 'number' | 'url';

for (const invoice of data.invoicesById.values()) {
  register(invoice.id, 'id');
  register(invoice.number, 'number');
  register(invoice.customer_name, 'name');
  register(invoice.customer_email, 'email');
  register(invoice.invoice_pdf, 'url');
  register(invoice.hosted_invoice_url, 'url');
  registerAddress(invoice.customer_address);
  registerAddress(invoice.customer_shipping?.address);
  register(invoice.customer_shipping?.name, 'name');
  for (const taxId of invoice.customer_tax_ids ?? []) register(taxId.value, 'taxid');
  register(typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id, 'id');
}

for (const note of data.creditNotes) {
  register(note.id, 'id');
  register(note.number, 'number');
  register(note.customer_balance_transaction as string | null, 'id');
  register(note.pdf, 'url');
}

/**
 * Fields of a balance transaction's source object that the exporter reads. Everything
 * else is dropped rather than anonymised — `payment_method_details` alone nests payer
 * names, emails and addresses several levels deep, and a whitelist cannot be outgrown by
 * a future API version the way a blocklist can.
 */
const KEPT_SOURCE_FIELDS = ['id', 'object', 'description', 'destination'] as const;

for (const transaction of data.balanceTransactions) {
  register(transaction.id, 'id');
  const source = transaction.source as unknown as Record<string, unknown> | string | null;
  if (source && typeof source === 'object') {
    register(source.id as string, 'id');
    const trimmed: Record<string, unknown> = {};
    for (const field of KEPT_SOURCE_FIELDS) {
      if (field in source) trimmed[field] = source[field];
    }
    (transaction as { source: unknown }).source = trimmed;
  }
}

// Product and line descriptions name the merchant's own offering.
for (const invoice of data.invoicesById.values()) {
  for (const line of invoice.lines?.data ?? []) register(line.description, 'name');
}
for (const price of data.pricesById.values()) register(price.nickname, 'name');

register(data.account.id, 'id');
register(data.account.business_profile?.name, 'name');
register(data.account.email, 'email');
register(data.account.business_profile?.support_email, 'email');
register(data.account.business_profile?.support_phone, 'number');
register(data.account.business_profile?.url, 'url');
registerAddress(data.account.business_profile?.support_address);
register(account.clientId, 'id');
register(account.datev.berater, 'number');
register(account.datev.mandant, 'number');

function registerAddress(address: { city?: string | null; line1?: string | null; line2?: string | null; postal_code?: string | null } | null | undefined): void {
  if (!address) return;
  register(address.city, 'address');
  register(address.line1, 'address');
  register(address.line2, 'address');
  register(address.postal_code, 'number');
}

// Longest first, so a short id cannot corrupt a longer one that contains it.
let ordered = [...replacements.entries()].sort((a, b) => b[0].length - a[0].length);

function reorder(): void {
  ordered = [...replacements.entries()].sort((a, b) => b[0].length - a[0].length);
}

/**
 * Registers prefixes of every known id.
 *
 * `Buchungstext` embeds a transaction id and is cut at 60 characters, so the CSV contains
 * a truncated id that would otherwise get an unrelated pseudonym. Id pseudonyms are built
 * per character, so a prefix of the original maps to the prefix of the replacement.
 */
function registerIdPrefixes(): void {
  for (const [from, to] of [...replacements.entries()]) {
    if (!STRIPE_ID.test(from)) continue;
    for (let length = from.length - 1; length >= 12; length--) {
      const prefix = from.slice(0, length);
      if (!replacements.has(prefix)) replacements.set(prefix, to.slice(0, length));
    }
  }
  reorder();
}

/**
 * Replaces every registered string and every Stripe id in one pass.
 *
 * Sequential `split`/`join` over thousands of entries would let a later, shorter entry
 * match inside the output of an earlier one and corrupt it. A single scan with a
 * longest-alternative-first pattern cannot: each position is rewritten exactly once.
 */
function anonymize(text: string): string {
  const keys = ordered.map(([from]) => from);
  const pattern = new RegExp(`${keys.map(escapeRegExp).join('|')}|${STRIPE_ID_SOURCE}`, 'g');

  return text.replace(pattern, (match) => {
    const known = replacements.get(match);
    if (known) return known;
    // A Stripe id no explicit field pointed at. Register it so every occurrence, here and
    // in the other files, gets the same pseudonym.
    const generated = pseudonym(match, 'id');
    replacements.set(match, generated);
    return generated;
  });
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ---------------------------------------------------------------------------
// Write the anonymised Stripe data.
// ---------------------------------------------------------------------------

await mkdir(outDir, { recursive: true });

const serialised = {
  // Only what the exporter reads. The full account object carries the company name,
  // statement descriptors and dashboard settings, none of which belong in a public repo.
  account: {
    id: data.account.id,
    object: data.account.object,
    country: data.account.country,
    default_currency: data.account.default_currency,
  },
  balanceTransactions: data.balanceTransactions,
  invoices: data.invoices,
  creditNotes: data.creditNotes,
  invoicesById: Object.fromEntries(data.invoicesById),
  pricesById: Object.fromEntries(data.pricesById),
  invoiceIdByTransaction: Object.fromEntries(data.invoiceIdByTransaction),
};

await writeFile(join(outDir, 'stripe.json'), anonymize(`${JSON.stringify(serialised, null, 1)}\n`));

// ---------------------------------------------------------------------------
// Write the anonymised reference CSVs, if a reference archive was given.
// ---------------------------------------------------------------------------

if (args.reference) {
  // stripe.json has been written by now, so every id is in the table; add their prefixes
  // before touching the CSVs, which contain truncated ids.
  registerIdPrefixes();

  const zip = new AdmZip(await readFile(args.reference));
  const expectedDir = join(outDir, 'expected-compat');
  await mkdir(expectedDir, { recursive: true });

  for (const entry of zip.getEntries()) {
    if (!entry.entryName.endsWith('.csv')) continue;
    const role = entry.entryName.startsWith('EXTF_Stripe_Zahlungen') ? 'payments' : 'invoices';
    const csv = neutraliseBranding(anonymize(entry.getData().toString('utf8')));
    await writeFile(join(expectedDir, `${role}.csv`), csv);
  }

  const documents = zip.getEntry('documents.zip');
  if (documents) {
    const inner = new AdmZip(documents.getData());
    const xml = inner.getEntry('document.xml')?.getData().toString('utf8') ?? '';
    const keywords = [...xml.matchAll(/<keywords>([^<]*)<\/keywords>/g)].map((match) => match[1] ?? '');
    await writeFile(
      join(expectedDir, 'documents.json'),
      `${anonymize(JSON.stringify({ keywords }, null, 1))}\n`,
    );
  }
}

// The mapping itself is a secret — it would undo the anonymisation.
process.stdout.write(
  `Wrote ${outDir} with ${replacements.size} replacements. ` +
    'Review the files before committing; the replacement table is intentionally not saved.\n',
);

/**
 * Replaces the labels in the EXTF header that name the tool which produced the reference
 * export.
 *
 * They are positional header fields, so they are rewritten by index rather than through
 * the replacement table — a two-character dictation shorthand would otherwise match text
 * all over the file. The golden test reads these values back out of the header, so it
 * still verifies that whatever is configured ends up in the right field.
 */
function neutraliseBranding(csv: string): string {
  const lines = csv.split('\n');
  const header = lines[0]?.split(';');
  if (!header || header.length < 31) return csv;
  header[16] = '"Reference Export"'; // field 17, Bezeichnung
  header[17] = '"RX"'; // field 18, Diktatkürzel
  header[30] = '"ReferenceTool"'; // field 31, Anwendungsinformation
  lines[0] = header.join(';');
  return lines.join('\n');
}

/** Same-length pseudonym, stable for a given input so repeated runs do not churn the diff. */
function pseudonym(value: string, kind: Kind): string {
  const digest = createHash('sha256').update(`stripe-jack:${value}`).digest('hex');

  if (kind === 'id') {
    // Preserve the Stripe prefix so the shape stays recognisable and parseable.
    const match = /^([a-z]+_(?:[0-9]+)?)(.*)$/.exec(value);
    if (match?.[1] && match[2] !== undefined) {
      return match[1] + fill(digest, match[2].length, ALNUM);
    }
    return fill(digest, value.length, ALNUM);
  }
  if (kind === 'email') {
    const local = fill(digest, Math.max(1, value.indexOf('@')), LOWER);
    const rest = value.slice(value.indexOf('@'));
    return value.includes('@') ? local + rest.replace(/[^@.]/g, 'x') : fill(digest, value.length, LOWER);
  }
  if (kind === 'url') {
    return value.replace(/[A-Za-z0-9]/g, (character, index: number) =>
      pick(digest, index, /[0-9]/.test(character) ? DIGITS : LOWER),
    );
  }
  if (kind === 'number' || kind === 'taxid') {
    return value.replace(/[A-Za-z]/g, (_c, index: number) => pick(digest, index, UPPER))
      .replace(/[0-9]/g, (_c, index: number) => pick(digest, index + 7, DIGITS));
  }
  // Names and addresses: keep word boundaries and punctuation, replace letters only.
  let cursor = 0;
  return value.replace(/[A-Za-zÀ-ÿ]/g, (character) => {
    const alphabet = character === character.toUpperCase() ? UPPER : LOWER;
    return pick(digest, cursor++, alphabet);
  });
}

function fill(digest: string, length: number, alphabet: string): string {
  let out = '';
  for (let index = 0; index < length; index++) out += pick(digest, index, alphabet);
  return out;
}

function pick(digest: string, index: number, alphabet: string): string {
  const byte = Number.parseInt(digest.slice((index * 2) % 62, ((index * 2) % 62) + 2) || '0', 16);
  return alphabet[byte % alphabet.length]!;
}

function parseArgs(argv: string[]): { month?: string; reference?: string } {
  const out: { month?: string; reference?: string } = {};
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] === '--month') out.month = argv[++index];
    if (argv[index] === '--reference') out.reference = argv[++index];
  }
  return out;
}
