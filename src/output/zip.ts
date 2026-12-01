/**
 * Packs files into a ZIP archive: the export that gets uploaded to DATEV, the document
 * archive inside it, and the two spreadsheets (an XLSX file is a ZIP of XML parts).
 *
 * Everything is already in memory, so the archive is built in one pass. Each entry records
 * its sizes and checksum in its local header — no trailing data descriptors — which is the
 * most widely readable form of the format.
 */

import { zipSync, type Zippable } from 'fflate';

export interface ZipEntry {
  name: string;
  content: Buffer;
}

/**
 * The entries reach fflate as object keys, and JavaScript lists keys that look like array
 * indices first and in numeric order. A file named `2026` would silently move to the front.
 * No name used here has that shape; the check keeps it that way.
 */
const ARRAY_INDEX = /^(?:0|[1-9]\d*)$/;

/**
 * Builds the archive. Entry order is preserved; for the export it matches the reference
 * archive: PRAP, income report, payments, invoices, documents.
 */
export function buildZip(entries: ZipEntry[], modified: Date = new Date()): Buffer {
  const files: Zippable = {};
  for (const entry of entries) {
    if (ARRAY_INDEX.test(entry.name)) {
      throw new Error(`ZIP entry "${entry.name}" would be reordered: purely numeric names are not supported`);
    }
    if (Object.hasOwn(files, entry.name)) throw new Error(`Duplicate ZIP entry "${entry.name}"`);
    files[entry.name] = entry.content;
  }

  const archive = zipSync(files, { level: 9, mtime: modified });
  return Buffer.from(archive.buffer, archive.byteOffset, archive.byteLength);
}
