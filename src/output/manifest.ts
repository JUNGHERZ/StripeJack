/**
 * The manifest written next to each export.
 *
 * It is the audit trail: what period was covered, which Stripe account it came from, how
 * many records of each kind were produced, and a checksum per file. If the tax firm ever
 * questions a figure, this file says exactly what was shipped and under which settings.
 */

import { createHash } from 'node:crypto';
import type { ZipEntry } from './zip.js';

export interface ManifestCounts {
  balanceTransactions: number;
  skippedTransactions: number;
  paymentRows: number;
  invoiceRows: number;
  documents: number;
  [key: string]: number;
}

export interface ManifestInput {
  account: string;
  stripeAccountId: string;
  clientId: string;
  period: { from: string; to: string };
  profile: string;
  currency: string;
  generatedAt: Date;
  counts: ManifestCounts;
  /** Sum of all `Umsatz` values per file, in major units, for a quick plausibility check. */
  totals: Record<string, number>;
  warnings: readonly string[];
  entries: ZipEntry[];
  zip: Buffer;
  toolVersion: string;
}

export interface Manifest {
  tool: string;
  version: string;
  generatedAt: string;
  account: string;
  stripeAccountId: string;
  clientId: string;
  profile: string;
  currency: string;
  period: { from: string; to: string };
  counts: ManifestCounts;
  totals: Record<string, number>;
  warnings: readonly string[];
  files: { name: string; bytes: number; sha256: string }[];
  archive: { bytes: number; sha256: string };
}

export function buildManifest(input: ManifestInput): Manifest {
  return {
    tool: 'StripeJack',
    version: input.toolVersion,
    generatedAt: input.generatedAt.toISOString(),
    account: input.account,
    stripeAccountId: input.stripeAccountId,
    clientId: input.clientId,
    profile: input.profile,
    currency: input.currency.toUpperCase(),
    period: input.period,
    counts: input.counts,
    totals: input.totals,
    warnings: input.warnings,
    files: input.entries.map((entry) => ({
      name: entry.name,
      bytes: entry.content.length,
      sha256: sha256(entry.content),
    })),
    archive: { bytes: input.zip.length, sha256: sha256(input.zip) },
  };
}

function sha256(content: Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}
