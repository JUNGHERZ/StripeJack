/**
 * Compares a produced export against a reference archive.
 *
 * The comparison is semantic, not byte-wise: the header timestamp, the document GUIDs and
 * the XLSX metadata differ on every run by design. Everything else must match, so a real
 * difference stands out instead of drowning in noise.
 */

import AdmZip from 'adm-zip';
import { readFile } from 'node:fs/promises';
import ExcelJS from 'exceljs';
import type { ZipEntry } from './output/zip.js';

/** Header field 6 is a generation timestamp; blanking it makes the header comparable. */
const HEADER_TIMESTAMP_FIELD = 5;

export async function compareWithReference(
  entries: ZipEntry[],
  referencePath: string,
): Promise<string[]> {
  const reference = new AdmZip(await readFile(referencePath));
  const referenceEntries = new Map(
    reference.getEntries().map((entry) => [normaliseName(entry.entryName), entry.getData()]),
  );

  const differences: string[] = [];

  for (const entry of entries) {
    const key = normaliseName(entry.name);
    const referenceContent = referenceEntries.get(key);
    if (!referenceContent) {
      differences.push(`${entry.name}: not present in the reference archive`);
      continue;
    }
    referenceEntries.delete(key);

    if (entry.name.endsWith('.csv')) {
      differences.push(...compareCsv(entry.name, entry.content, referenceContent));
    } else if (entry.name.endsWith('.xlsx')) {
      differences.push(...(await compareXlsx(entry.name, entry.content, referenceContent)));
    } else if (entry.name === 'documents.zip') {
      differences.push(...compareDocuments(entry.content, referenceContent));
    }
  }

  for (const name of referenceEntries.keys()) {
    differences.push(`${name}: present in the reference archive but not produced`);
  }

  return differences;
}

/** File names embed a client id and the period; only the role matters for matching. */
function normaliseName(name: string): string {
  if (name.startsWith('EXTF_Stripe_Zahlungen')) return 'payments.csv';
  if (name.startsWith('EXTF_Stripe_Rechnungen')) return 'invoices.csv';
  if (name.startsWith('Stripe_PRAP')) return 'prap.xlsx';
  if (name.startsWith('Income_By_Product')) return 'income.xlsx';
  return name;
}

function compareCsv(name: string, actual: Buffer, expected: Buffer): string[] {
  const differences: string[] = [];
  const actualLines = actual.toString('utf8').split('\n');
  const expectedLines = expected.toString('utf8').split('\n');

  const actualHeader = maskTimestamp(actualLines[0] ?? '');
  const expectedHeader = maskTimestamp(expectedLines[0] ?? '');
  if (actualHeader !== expectedHeader) {
    differences.push(`${name} header:\n    produced: ${actualHeader}\n    reference: ${expectedHeader}`);
  }

  if (actualLines.length !== expectedLines.length) {
    differences.push(
      `${name}: ${actualLines.length - 2} records produced, ${expectedLines.length - 2} in the reference`,
    );
  }

  const rows = Math.min(actualLines.length, expectedLines.length);
  for (let index = 1; index < rows; index++) {
    const actualRow = maskGuids(actualLines[index] ?? '');
    const expectedRow = maskGuids(expectedLines[index] ?? '');
    if (actualRow !== expectedRow) {
      differences.push(
        `${name} line ${index + 1}:\n    produced: ${actualRow}\n    reference: ${expectedRow}`,
      );
    }
  }

  return differences;
}

async function compareXlsx(name: string, actual: Buffer, expected: Buffer): Promise<string[]> {
  const differences: string[] = [];
  const actualSheets = await readSheets(actual);
  const expectedSheets = await readSheets(expected);

  for (const [sheetName, expectedRows] of expectedSheets) {
    const actualRows = actualSheets.get(sheetName);
    if (!actualRows) {
      differences.push(`${name}: sheet "${sheetName}" missing`);
      continue;
    }
    const rows = Math.max(actualRows.length, expectedRows.length);
    for (let index = 0; index < rows; index++) {
      const actualRow = (actualRows[index] ?? []).join(' | ');
      const expectedRow = (expectedRows[index] ?? []).join(' | ');
      if (actualRow !== expectedRow) {
        differences.push(
          `${name} [${sheetName}] row ${index + 1}:\n    produced: ${actualRow}\n    reference: ${expectedRow}`,
        );
      }
    }
  }

  for (const sheetName of actualSheets.keys()) {
    if (!expectedSheets.has(sheetName)) differences.push(`${name}: unexpected sheet "${sheetName}"`);
  }

  return differences;
}

async function readSheets(content: Buffer): Promise<Map<string, string[][]>> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(content as unknown as ArrayBuffer);
  const sheets = new Map<string, string[][]>();

  workbook.eachSheet((sheet) => {
    const rows: string[][] = [];
    sheet.eachRow({ includeEmpty: true }, (row) => {
      const values: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell) => {
        values.push(cell.value === null || cell.value === undefined ? '' : String(cell.value));
      });
      rows.push(values);
    });
    sheets.set(sheet.name, rows);
  });

  return sheets;
}

/**
 * Compares the document archives by their `document.xml` structure. The PDFs themselves
 * are regenerated by Stripe on every download and never byte-identical, so only the
 * number of documents and their keywords are meaningful.
 */
function compareDocuments(actual: Buffer, expected: Buffer): string[] {
  const differences: string[] = [];
  const actualKeywords = keywordsOf(actual);
  const expectedKeywords = keywordsOf(expected);

  if (actualKeywords.length !== expectedKeywords.length) {
    differences.push(
      `documents.zip: ${actualKeywords.length} documents produced, ${expectedKeywords.length} in the reference`,
    );
  }

  const actualCounts = countBy(actualKeywords);
  const expectedCounts = countBy(expectedKeywords);
  for (const [keyword, count] of expectedCounts) {
    const actualCount = actualCounts.get(keyword) ?? 0;
    if (actualCount !== count) {
      differences.push(`documents.zip: keyword ${keyword} appears ${actualCount}x, reference has ${count}x`);
    }
  }
  for (const keyword of actualCounts.keys()) {
    if (!expectedCounts.has(keyword)) differences.push(`documents.zip: unexpected keyword ${keyword}`);
  }

  return differences;
}

function keywordsOf(archive: Buffer): string[] {
  const zip = new AdmZip(archive);
  const xml = zip.getEntry('document.xml')?.getData().toString('utf8') ?? '';
  return [...xml.matchAll(/<keywords>([^<]*)<\/keywords>/g)].map((match) => match[1] ?? '');
}

function countBy(values: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
}

function maskTimestamp(header: string): string {
  const fields = header.split(';');
  if (fields.length > HEADER_TIMESTAMP_FIELD) fields[HEADER_TIMESTAMP_FIELD] = '<timestamp>';
  return fields.join(';');
}

function maskGuids(line: string): string {
  return line.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<guid>');
}
