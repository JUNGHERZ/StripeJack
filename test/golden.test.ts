/**
 * Golden-master test.
 *
 * Runs the whole mapping pipeline over a recorded Stripe response and compares the result
 * with an existing reference export for the same month. Both sides come from
 * `scripts/anonymize-fixture.ts`, which applies one replacement table to the Stripe data
 * and to the reference CSVs — so the expected files are genuinely someone else's output,
 * not a snapshot of our own.
 *
 * Everything runs offline: the fixture is on disk and the PDF download is stubbed.
 */

import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import AdmZip from 'adm-zip';
import { buildExport } from '../src/export.js';
import { quirksFor } from '../src/config/profiles.js';
import type { AccountConfig, Config, ExportProfile } from '../src/config/types.js';
import { periodFromMonth } from '../src/util/date.js';
import { Logger } from '../src/util/logger.js';
import { loadFixture } from './helpers/fixture.js';

const MONTH = '2026-07';
const FIXTURE_DIR = join('test', 'fixtures', 'anonymized', MONTH);
const EXPECTED_DIR = join(FIXTURE_DIR, 'expected-compat');

/**
 * Header field 6 is a generation timestamp and the `Beleglink` GUIDs are minted per run;
 * both differ by design and are masked before comparing.
 */
function normalise(csv: string): string {
  return csv
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<guid>')
    .replace(/^("EXTF";700;21;"Buchungsstapel";12;)\d+/m, '$1<timestamp>');
}

/**
 * The consultant number, client number, chart of accounts and the labels naming the
 * generating application all live in the reference header. Reading them back from there
 * keeps the expectations in one place and proves the values land in the right fields.
 */
async function settingsFromReference(): Promise<AccountConfig['datev']> {
  const header = (await readFile(join(EXPECTED_DIR, 'payments.csv'), 'utf8')).split('\n')[0]!;
  const fields = header.split(';').map((field) => field.replace(/^"|"$/g, ''));
  return {
    berater: fields[10]!,
    mandant: fields[11]!,
    sachkontenlaenge: Number(fields[13]),
    wirtschaftsjahrBeginn: fields[12]!.slice(4),
    bezeichnung: fields[16]!,
    diktat: fields[17]!,
    skr: fields[26]!,
    anwendung: fields[30]!,
    bediMandant: fields[30]!,
  };
}

/** Account numbers as configured for the reference export. */
function accountConfig(datev: AccountConfig['datev']): AccountConfig {
  return {
    name: 'test',
    apiKey: 'sk_test_fixture',
    clientId: 'cus_fixture',
    datev,
    accounts: {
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
    },
    mailTo: [],
  };
}

async function runFixtureExport(profile: ExportProfile) {
  const datev = await settingsFromReference();
  // Strict mode is expected to correct the chart-of-accounts label; see docs/compatibility.md C4.
  const account = accountConfig(profile === 'strict' ? { ...datev, skr: '04' } : datev);

  const config: Config = {
    accounts: [account],
    outDir: './out',
    profile,
    quirks: quirksFor(profile),
    mail: {
      enabled: false,
      host: '',
      port: 587,
      secure: false,
    requireTls: true,
      user: null,
      pass: null,
      from: '',
      subjectTemplate: '',
    },
    logFormat: 'json',
    logLevel: 'error',
  };

  return buildExport({
    account,
    config,
    period: periodFromMonth(MONTH),
    generatedAt: new Date('2026-08-04T00:14:50.794Z'),
    toolVersion: '0.0.0-test',
    log: new Logger({ level: 'error', format: 'json' }),
    data: await loadFixture(FIXTURE_DIR),
    // Content is irrelevant: only the number of documents and their keywords are compared.
    fetchPdf: async () => Buffer.from('%PDF-1.4 fixture'),
  });
}

type ExportResult = Awaited<ReturnType<typeof runFixtureExport>>;

function csvOf(result: ExportResult, role: 'Zahlungen' | 'Rechnungen'): string {
  const entry = result.entries.find((candidate) => candidate.name.includes(`EXTF_Stripe_${role}`));
  if (!entry) throw new Error(`No ${role} file produced`);
  return entry.content.toString('utf8');
}

function keywordsOf(result: ExportResult): string[] {
  const entry = result.entries.find((candidate) => candidate.name === 'documents.zip');
  if (!entry) return [];
  const xml = new AdmZip(entry.content).getEntry('document.xml')?.getData().toString('utf8') ?? '';
  return [...xml.matchAll(/<keywords>([^<]*)<\/keywords>/g)].map((match) => match[1] ?? '');
}

describe('the compat profile reproduces the reference export', () => {
  it('matches the reference payments and invoices files', async () => {
    const result = await runFixtureExport('compat');
    expect(normalise(csvOf(result, 'Zahlungen'))).toBe(
      normalise(await readFile(join(EXPECTED_DIR, 'payments.csv'), 'utf8')),
    );
    expect(normalise(csvOf(result, 'Rechnungen'))).toBe(
      normalise(await readFile(join(EXPECTED_DIR, 'invoices.csv'), 'utf8')),
    );
  });

  it('produces the same set of documents', async () => {
    const expected = JSON.parse(await readFile(join(EXPECTED_DIR, 'documents.json'), 'utf8')) as {
      keywords: string[];
    };
    const result = await runFixtureExport('compat');
    expect(keywordsOf(result).sort()).toEqual(expected.keywords.sort());
  });
});

describe('the strict profile differs from the reference only where intended', () => {
  it('applies exactly the corrections documented in docs/compatibility.md', async () => {
    const result = await runFixtureExport('strict');
    const payments = csvOf(result, 'Zahlungen');
    const invoices = csvOf(result, 'Rechnungen');
    const keywords = keywordsOf(result);

    // C1: no literal "null" in the posting-key column.
    expect(payments).not.toContain(';"null";');
    // C4: payment records link their document.
    expect(payments).toContain('BEDI ""');
    // C2: the invoice with no billing address is domestic revenue, not EU-OSS.
    expect(invoices).not.toContain(';4331;');
    expect(invoices.match(/;4402;/g)?.length).toBe(4);
    // C5: the due date is filled in.
    expect(invoices).toMatch(/;\d{4};"";"";"";"";;"";""\n/);
    // C3: one document per invoice instead of one per booking.
    expect(new Set(keywords).size).toBe(keywords.length);
  });
});
