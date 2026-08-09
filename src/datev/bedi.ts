/**
 * Builds `documents.zip` — the PDF archive DATEV calls BEDI (Belegdatenimport).
 *
 * Each document gets a GUID; booking records reference it through `Beleglink` as
 * `BEDI "<guid>"`. Documents that are not linked from a record are still found through
 * their `<keywords>` entry, which carries the invoice number.
 */

import archiver from 'archiver';
import { randomUUID } from 'node:crypto';
import type Stripe from 'stripe';
import type { DatevConfig, QuirkFlags } from '../config/types.js';
import { downloadPdf } from '../stripe/fetch.js';
import type { ExpandedBalanceTransaction } from '../stripe/fetch.js';
import { formatBediTimestamp, formatMonth } from '../util/date.js';
import type { Period } from '../util/date.js';
import type { Logger } from '../util/logger.js';

/** How many PDFs to download at once — enough to be quick, gentle enough on the API. */
const DOWNLOAD_CONCURRENCY = 6;

export interface BediDocument {
  guid: string;
  fileName: string;
  /** Invoice or credit note number; DATEV matches documents to bookings by this. */
  keyword: string;
  content: Buffer;
}

export interface BediResult {
  /** The `documents.zip` payload, or `null` when there is nothing to ship. */
  archive: Buffer | null;
  documents: BediDocument[];
  /** GUID per invoice / credit note id, for the `Beleglink` fields. */
  guidsByObjectId: Map<string, string>;
  warnings: string[];
}

export interface BediInput {
  /** Invoices booked in the "Rechnungen" batch. */
  invoices: Stripe.Invoice[];
  /** Credit notes booked in the same batch. */
  creditNotes: Stripe.CreditNote[];
  /** Balance transactions, used to attach a copy to each payment that settles an invoice. */
  transactions: ExpandedBalanceTransaction[];
  invoicesById: Map<string, Stripe.Invoice>;
  /** Invoice id per balance transaction id. */
  invoiceIdByTransaction: Map<string, string>;
  apiKey: string;
  datev: DatevConfig;
  quirks: QuirkFlags;
  period: Period;
  generatedAt: Date;
  log: Logger;
  /** Overrides the PDF download. Tests inject a stub so they need no network. */
  fetchPdf?: (url: string, apiKey: string) => Promise<Buffer>;
}

export async function buildDocuments(input: BediInput): Promise<BediResult> {
  const { invoices, creditNotes, transactions, invoicesById, quirks, log } = input;
  const warnings: string[] = [];

  // Every source that needs a PDF, in the order the reference export produces them:
  // invoices first, then credit notes, then one copy per settling payment.
  const sources: PdfSource[] = [];

  for (const invoice of invoices) {
    if (!invoice.id) continue;
    if (!invoice.invoice_pdf) {
      warnings.push(`Invoice ${invoice.number ?? invoice.id} has no PDF — no document attached.`);
      continue;
    }
    sources.push({
      objectId: invoice.id,
      url: invoice.invoice_pdf,
      keyword: invoice.number ?? invoice.id,
      linkable: true,
    });

    // A voided invoice is booked twice, once as the invoice and once as its reversal. C3
    // gives the second booking its own copy of the same PDF; otherwise both share one.
    if (invoice.status === 'void' && quirks.duplicateInvoiceDocuments) {
      sources.push({
        objectId: `${invoice.id}#void`,
        url: invoice.invoice_pdf,
        keyword: invoice.number ?? invoice.id,
        linkable: true,
      });
    }
  }

  // C16 leaves credit notes out of the batch; their documents go with them.
  for (const note of quirks.omitCreditNotes ? [] : creditNotes) {
    if (!note.pdf) {
      warnings.push(`Credit note ${note.number} has no PDF — no document attached.`);
      continue;
    }
    sources.push({ objectId: note.id, url: note.pdf, keyword: note.number, linkable: true });
  }

  for (const transaction of transactions) {
    const invoiceId = input.invoiceIdByTransaction.get(transaction.id);
    if (!invoiceId) continue;
    const invoice = invoicesById.get(invoiceId);
    if (!invoice?.invoice_pdf) continue;

    const alreadyLinked = sources.some((source) => source.objectId === invoiceId && source.linkable);

    // C3: compatibility mode attaches a separate copy of the PDF for the payment side,
    // under its own GUID. In strict mode one document serves both bookings; a payment for
    // an invoice from an earlier period still needs its own copy either way.
    if (alreadyLinked && !quirks.duplicateInvoiceDocuments) continue;

    sources.push({
      objectId: alreadyLinked ? `${invoiceId}#payment-${transaction.id}` : invoiceId,
      url: invoice.invoice_pdf,
      keyword: invoice.number ?? invoiceId,
      linkable: !alreadyLinked,
    });
  }

  if (sources.length === 0) {
    return { archive: null, documents: [], guidsByObjectId: new Map(), warnings };
  }

  const documents = await downloadAll(sources, input.apiKey, input.fetchPdf ?? downloadPdf, warnings, log);
  if (documents.length === 0) {
    return { archive: null, documents: [], guidsByObjectId: new Map(), warnings };
  }

  const guidsByObjectId = new Map<string, string>();
  for (const { source, document } of documents) {
    if (source.linkable) guidsByObjectId.set(source.objectId, document.guid);
  }

  const xml = buildDocumentXml(
    documents.map(({ document }) => document),
    input.datev,
    input.period,
    input.generatedAt,
  );

  const archive = await zipDocuments(
    documents.map(({ document }) => document),
    xml,
  );

  return { archive, documents: documents.map(({ document }) => document), guidsByObjectId, warnings };
}

interface PdfSource {
  /** Key used to look the GUID up later. */
  objectId: string;
  url: string;
  keyword: string;
  /** Whether a booking record may reference this document via `Beleglink`. */
  linkable: boolean;
}

async function downloadAll(
  sources: PdfSource[],
  apiKey: string,
  fetchPdf: (url: string, apiKey: string) => Promise<Buffer>,
  warnings: string[],
  log: Logger,
): Promise<{ source: PdfSource; document: BediDocument }[]> {
  const results: { source: PdfSource; document: BediDocument }[] = [];
  let cursor = 0;

  async function worker(): Promise<void> {
    while (cursor < sources.length) {
      const source = sources[cursor++];
      if (!source) return;
      try {
        const content = await fetchPdf(source.url, apiKey);
        const guid = randomUUID();
        results.push({
          source,
          document: { guid, fileName: `${guid}.pdf`, keyword: source.keyword, content },
        });
      } catch (error) {
        warnings.push(`Document for ${source.keyword} could not be downloaded: ${(error as Error).message}`);
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(DOWNLOAD_CONCURRENCY, sources.length) }, () => worker()),
  );

  // Concurrency scrambles completion order; restore the deterministic source order so
  // repeated runs produce the same archive layout.
  results.sort((a, b) => sources.indexOf(a.source) - sources.indexOf(b.source));
  log.info('Documents downloaded', { count: results.length, requested: sources.length });
  return results;
}

/** Builds the BEDI `document.xml` index. */
export function buildDocumentXml(
  documents: BediDocument[],
  datev: DatevConfig,
  period: Period,
  generatedAt: Date,
): string {
  const entries = documents
    .map(
      (document) => `        <document guid="${document.guid}" processID="2">
            <keywords>${escapeXml(document.keyword)}</keywords>
            <extension xsi:type="File" name="${document.fileName}"/>
            <repository>
                <level id="1" name="${escapeXml(datev.bediMandant)}"/>
                <level id="2" name="${formatMonth(period.from)}"/>
                <level id="3" name="Stripe"/>
            </repository>
        </document>`,
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<archive xmlns="http://xml.datev.de/bedi/tps/document/v06.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://xml.datev.de/bedi/tps/document/v06.0 Document_v060.xsd" version="6.0" generatingSystem="${escapeXml(datev.anwendung)}">
    <header>
        <date>${formatBediTimestamp(generatedAt)}</date>
    </header>
    <content>
${entries}
    </content>
</archive>
`;
}

async function zipDocuments(documents: BediDocument[], xml: string): Promise<Buffer> {
  const archive = archiver('zip', { zlib: { level: 9 } });
  const chunks: Buffer[] = [];
  archive.on('data', (chunk: Buffer) => chunks.push(chunk));

  const done = new Promise<void>((resolve, reject) => {
    archive.on('end', () => resolve());
    archive.on('error', reject);
  });

  for (const document of documents) archive.append(document.content, { name: document.fileName });
  archive.append(Buffer.from(xml, 'utf8'), { name: 'document.xml' });
  await archive.finalize();
  await done;

  return Buffer.concat(chunks);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
