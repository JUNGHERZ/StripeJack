/**
 * Packs the export files into the ZIP that gets uploaded to DATEV.
 */

import archiver from 'archiver';

export interface ZipEntry {
  name: string;
  content: Buffer;
}

/**
 * Builds the archive. Entry order is preserved and matches the reference export:
 * PRAP, income report, payments, invoices, documents.
 */
export async function buildZip(entries: ZipEntry[]): Promise<Buffer> {
  const archive = archiver('zip', { zlib: { level: 9 } });
  const chunks: Buffer[] = [];
  archive.on('data', (chunk: Buffer) => chunks.push(chunk));

  const done = new Promise<void>((resolve, reject) => {
    archive.on('end', () => resolve());
    archive.on('error', reject);
  });

  for (const entry of entries) archive.append(entry.content, { name: entry.name });
  await archive.finalize();
  await done;

  return Buffer.concat(chunks);
}
