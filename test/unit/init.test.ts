import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { runInit } from '../../src/config/init.js';

/** Feeds the given answers, in order, to one `runInit` run. */
async function init(answers: string[], path: string, force = false) {
  const output = new PassThrough();
  output.resume(); // drain, otherwise the writes back up
  const result = await runInit({
    path,
    force,
    input: Readable.from([`${answers.join('\n')}\n`]),
    output,
  });
  return { result, contents: await readFile(path, 'utf8') };
}

const ANSWERS_SKR04 = [
  'sk_live_abcdefghijklmnop', // Stripe key
  '1234567', // Beraternummer
  '54321', // Mandantennummer
  '', // Sachkontenlänge -> 4
  '', // Kontenrahmen -> 04
  '10004', // Debitorenkonto
  '', '', '', '', // fee, transit, balance, suspense -> defaults
  '', '', // revenue standard, reduced -> defaults
  'n', // no cross-border
  '', // output dir -> default
  'n', // no mail
];

describe('stripe-jack init', () => {
  it('writes a valid configuration from the defaults', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'stripe-jack-'));
    const { contents } = await init(ANSWERS_SKR04, join(dir, '.env'));

    expect(contents).toContain('STRIPE_API_SEC_KEY=sk_live_abcdefghijklmnop');
    expect(contents).toContain('DATEV_BERATER=1234567');
    expect(contents).toContain('EXTF_SKR=04');
    // SKR 04 defaults.
    expect(contents).toContain('KONTO_GEBUEHREN=6855');
    expect(contents).toContain('KONTO_GUTHABEN=1810');
    expect(contents).toContain('ERLOES_REGEL=4400');
    // Declined sections are left out entirely rather than written empty.
    expect(contents).not.toContain('ERLOES_EU_OSS');
    expect(contents).not.toContain('MAIL_ENABLED');
  });

  it('switches every default when SKR 03 is chosen', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'stripe-jack-'));
    const answers = [...ANSWERS_SKR04];
    answers[4] = '03';
    const { contents } = await init(answers, join(dir, '.env'));

    expect(contents).toContain('EXTF_SKR=03');
    expect(contents).toContain('KONTO_GEBUEHREN=4970');
    expect(contents).toContain('KONTO_GUTHABEN=1210');
    expect(contents).toContain('ERLOES_REGEL=8400');
  });

  it('re-asks until a receivable account is in the debtor range', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'stripe-jack-'));
    const answers = [...ANSWERS_SKR04];
    // 4400 is a revenue account: DATEV would treat it as a general-ledger posting.
    answers.splice(5, 1, '4400', '10004');
    const { contents } = await init(answers, join(dir, '.env'));
    expect(contents).toContain('KONTO_DEBITOR=10004');
  });

  it('refuses to overwrite an existing file unless forced', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'stripe-jack-'));
    const path = join(dir, '.env');
    await writeFile(path, 'KEEP=me\n');

    await expect(init(ANSWERS_SKR04, path)).rejects.toThrow(/already exists/);
    expect(await readFile(path, 'utf8')).toBe('KEEP=me\n');

    const { contents } = await init(ANSWERS_SKR04, path, true);
    expect(contents).not.toContain('KEEP=me');
  });

  it('reports a truncated session instead of writing half a file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'stripe-jack-'));
    await expect(init(['sk_live_abcdefghijklmnop'], join(dir, '.env'))).rejects.toThrow(
      /Input ended before setup was complete/,
    );
  });
});
