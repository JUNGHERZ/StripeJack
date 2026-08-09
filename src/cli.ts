#!/usr/bin/env node
/**
 * Command line entry point.
 *
 * Exit codes are part of the contract with cron and CI:
 *   0 success · 1 configuration · 2 Stripe/network · 3 data · 4 mail · 5 lock held
 */

import { Command } from 'commander';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfigError, loadConfig } from './config/env.js';
import type { AccountConfig, Config, ExportProfile } from './config/types.js';
import { DataError, runExport } from './export.js';
import { MailError, sendExport } from './output/mailer.js';
import { createStripeClient } from './stripe/client.js';
import { lastCompletedMonth, periodFromDates, periodFromMonth, formatMonth } from './util/date.js';
import type { Period } from './util/date.js';
import { acquireLock, LockBusyError } from './util/lock.js';
import { Logger } from './util/logger.js';

export const EXIT = {
  ok: 0,
  config: 1,
  stripe: 2,
  data: 3,
  mail: 4,
  locked: 5,
} as const;

const program = new Command();

program
  .name('stripe-jack')
  .description('Export Stripe transactions to DATEV (EXTF Buchungsstapel, BEDI documents, PRAP).')
  .version(await readVersion());

program
  .command('export', { isDefault: true })
  .description('Produce a DATEV export archive for a period. Defaults to the last completed month.')
  .option('--month <YYYY-MM>', 'export a single calendar month')
  .option('--from <YYYY-MM-DD>', 'start of a custom period (requires --to)')
  .option('--to <YYYY-MM-DD>', 'end of a custom period (requires --from)')
  .option('--account <name>', 'restrict the run to one configured account')
  .option('--out <dir>', 'output directory (overrides EXPORT_OUT_DIR)')
  .option('--profile <name>', 'strict | compat')
  .option('--no-mail', 'never send mail, regardless of MAIL_ENABLED')
  .option('--dry-run', 'produce nothing on disk and send no mail; report what would happen')
  .option('--force', 'overwrite an existing archive for the same period')
  .option('--env-file <path>', 'path to the .env file')
  .action(async (options) => {
    process.exitCode = await runExportCommand(options);
  });

program
  .command('init')
  .description('Create a .env interactively. Run this first.')
  .option('--out <path>', 'where to write the file', '.env')
  .option('--force', 'replace an existing file instead of refusing')
  .action(async (options) => {
    process.exitCode = await runInitCommand(options);
  });

program
  .command('accounts')
  .description('Show the resolved configuration without contacting Stripe.')
  .option('--env-file <path>', 'path to the .env file')
  .action(async (options) => {
    process.exitCode = await runAccountsCommand(options);
  });

program
  .command('verify')
  .description('Compare a produced export against a reference archive, field by field.')
  .requiredOption('--against <zip>', 'reference archive to compare with')
  .option('--month <YYYY-MM>', 'period to produce for the comparison')
  .option('--from <YYYY-MM-DD>', 'start of the period, when it is not a whole month')
  .option('--to <YYYY-MM-DD>', 'end of the period, inclusive')
  .option('--account <name>', 'account to export')
  .option('--profile <name>', 'strict | compat', 'compat')
  .option('--env-file <path>', 'path to the .env file')
  .action(async (options) => {
    process.exitCode = await runVerifyCommand(options);
  });

await program.parseAsync(process.argv);

interface ExportOptions {
  month?: string;
  from?: string;
  to?: string;
  account?: string;
  out?: string;
  profile?: string;
  mail?: boolean;
  dryRun?: boolean;
  force?: boolean;
  envFile?: string;
}

async function runExportCommand(options: ExportOptions): Promise<number> {
  let config: Config;
  let period: Period;

  try {
    config = loadConfig({
      profile: parseProfile(options.profile),
      outDir: options.out,
      account: options.account,
      noMail: options.mail === false,
      envFile: options.envFile,
    });
    period = resolvePeriod(options);
  } catch (error) {
    reportConfigError(error);
    return error instanceof ConfigError ? EXIT.config : EXIT.config;
  }

  const log = new Logger({ level: config.logLevel, format: config.logFormat });
  const month = formatMonth(period.from);
  log.info('Export starting', {
    period: `${period.from.toISOString().slice(0, 10)} .. ${period.to.toISOString().slice(0, 10)}`,
    profile: config.profile,
    accounts: config.accounts.map((account) => account.name).join(', '),
    dryRun: Boolean(options.dryRun),
  });

  let worstExit: number = EXIT.ok;

  for (const account of config.accounts) {
    const exit = await exportOneAccount(account, config, period, month, options, log);
    if (exit !== EXIT.ok) worstExit = Math.max(worstExit, exit);
  }

  return worstExit;
}

async function exportOneAccount(
  account: AccountConfig,
  config: Config,
  period: Period,
  month: string,
  options: ExportOptions,
  parentLog: Logger,
): Promise<number> {
  const log = parentLog.child({ account: account.name });
  const outDir = resolve(config.outDir, account.name === 'default' ? '.' : account.name);
  const lockFile = join(outDir, `.stripe-jack-${month}.lock`);

  let lock;
  try {
    await mkdir(outDir, { recursive: true });
    lock = await acquireLock(lockFile, account.name);
  } catch (error) {
    if (error instanceof LockBusyError) {
      log.error('Another run is already exporting this account', { lockFile });
      return EXIT.locked;
    }
    log.error('Could not acquire the export lock', { reason: (error as Error).message });
    return EXIT.config;
  }

  try {
    const stripe = createStripeClient(account.apiKey);
    const result = await runExport({
      stripe,
      account,
      config,
      period,
      generatedAt: new Date(),
      toolVersion: await readVersion(),
      log,
    });

    for (const warning of result.warnings) log.warn(warning);

    const target = join(outDir, result.fileName);
    // The file name carries a fresh UUID every run, so collisions can only come from a
    // manifest for the same account and period.
    const manifestTarget = join(outDir, `stripe-jack_${account.name}_${month}.manifest.json`);
    if (existsSync(manifestTarget) && !options.force && !options.dryRun) {
      log.error('An export for this period already exists — pass --force to replace it', {
        manifest: manifestTarget,
      });
      return EXIT.data;
    }

    if (options.dryRun) {
      log.info('Dry run — nothing written', {
        file: result.fileName,
        bytes: result.zip.length,
        ...countsOf(result.manifest),
      });
    } else {
      await writeFile(target, result.zip);
      await writeFile(manifestTarget, `${JSON.stringify(result.manifest, null, 2)}\n`);
      log.info('Export written', { file: target, bytes: result.zip.length, ...countsOf(result.manifest) });
    }

    try {
      await sendExport({
        mail: config.mail,
        account,
        month,
        fileName: result.fileName,
        zip: result.zip,
        summary: summaryLines(result.manifest),
        dryRun: Boolean(options.dryRun),
        log,
      });
    } catch (error) {
      // The archive is already on disk; a failed mail must not look like a failed export.
      log.error((error as MailError).message);
      return EXIT.mail;
    }

    return EXIT.ok;
  } catch (error) {
    if (error instanceof DataError) {
      log.error(error.message);
      return EXIT.data;
    }
    log.error('Export failed', { reason: (error as Error).message });
    if (process.env.STRIPE_JACK_DEBUG) log.error(String((error as Error).stack));
    return EXIT.stripe;
  } finally {
    await lock.release();
  }
}

async function runInitCommand(options: { out?: string; force?: boolean }): Promise<number> {
  try {
    const { runInit } = await import('./config/init.js');
    const result = await runInit({ path: options.out, force: Boolean(options.force) });
    process.stdout.write(
      [
        '',
        `Wrote ${result.path}.`,
        '',
        'Next steps:',
        '  stripe-jack accounts     # re-read the file and show what it resolves to',
        '  stripe-jack export       # export the last completed month',
        '',
      ].join('\n'),
    );
    return EXIT.ok;
  } catch (error) {
    reportConfigError(error);
    return EXIT.config;
  }
}

async function runAccountsCommand(options: { envFile?: string }): Promise<number> {
  try {
    const config = loadConfig({ envFile: options.envFile });
    for (const account of config.accounts) {
      process.stdout.write(
        [
          `account: ${account.name}`,
          `  key:        ${account.apiKey.slice(0, 12)}***`,
          `  client id:  ${account.clientId ?? '(Stripe account id)'}`,
          `  consultant: ${account.datev.berater} / client ${account.datev.mandant}`,
          `  chart:      SKR ${account.datev.skr}, ${account.datev.sachkontenlaenge}-digit accounts`,
          `  debtor:     ${account.accounts.debitor}`,
          `  balance:    ${account.accounts.guthaben}, transit ${account.accounts.geldtransit}`,
          `  fees:       ${account.accounts.gebuehren}`,
          `  revenue:    ${account.accounts.erloesRegel} (standard), ${account.accounts.erloesErmaessigt || '-'} (reduced)`,
          `  suspense:   ${account.accounts.klaerung}`,
          `  mail to:    ${account.mailTo.join(', ') || '(none)'}`,
          '',
        ].join('\n'),
      );
    }
    process.stdout.write(`profile: ${config.profile}\nmail: ${config.mail.enabled ? 'enabled' : 'disabled'}\n`);
    return EXIT.ok;
  } catch (error) {
    reportConfigError(error);
    return EXIT.config;
  }
}

async function runVerifyCommand(options: {
  against: string;
  month?: string;
  from?: string;
  to?: string;
  account?: string;
  profile?: string;
  envFile?: string;
}): Promise<number> {
  const { compareWithReference } = await import('./verify.js');
  try {
    const config = loadConfig({
      profile: parseProfile(options.profile),
      account: options.account,
      noMail: true,
      envFile: options.envFile,
    });
    const period = resolvePeriod({ month: options.month, from: options.from, to: options.to });
    const log = new Logger({ level: config.logLevel, format: config.logFormat });
    const account = config.accounts[0];
    if (!account) {
      log.error('No account configured — run `stripe-jack init`');
      return EXIT.config;
    }

    const result = await runExport({
      stripe: createStripeClient(account.apiKey),
      account,
      config,
      period,
      generatedAt: new Date(),
      toolVersion: await readVersion(),
      log,
    });

    const differences = await compareWithReference(result.entries, options.against);
    if (differences.length === 0) {
      process.stdout.write('No differences.\n');
      return EXIT.ok;
    }
    process.stdout.write(`${differences.length} difference(s):\n`);
    for (const difference of differences) process.stdout.write(`  ${difference}\n`);
    return EXIT.data;
  } catch (error) {
    reportConfigError(error);
    return error instanceof ConfigError ? EXIT.config : EXIT.stripe;
  }
}

function resolvePeriod(options: { month?: string; from?: string; to?: string }): Period {
  if (options.from || options.to) {
    if (!options.from || !options.to) {
      throw new ConfigError('--from and --to must be given together');
    }
    if (options.month) throw new ConfigError('--month cannot be combined with --from/--to');
    return periodFromDates(options.from, options.to);
  }
  return periodFromMonth(options.month ?? lastCompletedMonth());
}

function parseProfile(raw: string | undefined): ExportProfile | undefined {
  if (raw === undefined) return undefined;
  if (raw === 'strict' || raw === 'compat') return raw;
  throw new ConfigError(`Invalid --profile "${raw}". Use "strict" or "compat".`);
}

function countsOf(manifest: { counts: Record<string, number> }): Record<string, number> {
  return manifest.counts;
}

function summaryLines(manifest: {
  counts: Record<string, number>;
  totals: Record<string, number>;
  warnings: readonly string[];
}): string[] {
  const lines = [
    `Balance transactions: ${manifest.counts.balanceTransactions} (skipped: ${manifest.counts.skippedTransactions})`,
    `Payment records: ${manifest.counts.paymentRows}`,
    `Invoice records: ${manifest.counts.invoiceRows}`,
    `Documents: ${manifest.counts.documents}`,
    `Total payments: ${manifest.totals.payments}`,
    `Total invoices: ${manifest.totals.invoices}`,
  ];
  if (manifest.warnings.length > 0) {
    lines.push('', 'Warnings:', ...manifest.warnings.map((warning) => `  - ${warning}`));
  }
  return lines;
}

function reportConfigError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
}

async function readVersion(): Promise<string> {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    const raw = await readFile(join(here, '..', 'package.json'), 'utf8');
    return (JSON.parse(raw) as { version?: string }).version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}
