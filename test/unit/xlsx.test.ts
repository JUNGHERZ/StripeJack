/**
 * The spreadsheet writer and reader that replaced exceljs in 1.2.0.
 *
 * The writer has to keep the representation the reports always had — text in the shared
 * string table, numbers as bare values. The reader has to read workbooks written by other
 * programs, such as the predecessor's Apache POI files, the way `verify` compares them.
 */

import { describe, expect, it } from 'vitest';
import AdmZip from 'adm-zip';
import { columnName, readXlsx, readXlsxValues, writeXlsx } from '../../src/output/xlsx.js';
import { buildZip } from '../../src/output/zip.js';

function partsOf(xlsx: Buffer): Map<string, string> {
  return new Map(new AdmZip(xlsx).getEntries().map((entry) => [entry.entryName, entry.getData().toString('utf8')]));
}

describe('writing a workbook', () => {
  it('stores text as shared strings and numbers as bare values', () => {
    const xlsx = writeXlsx([
      {
        name: 'Sheet1',
        rows: [
          ['Netto', 'Laufzeit'],
          ['149', 12],
          ['', 46231],
        ],
      },
    ]);
    const sheet = partsOf(xlsx).get('xl/worksheets/sheet1.xml')!;

    expect(sheet).toContain('<c r="A1" t="s"><v>0</v></c>');
    expect(sheet).toContain('<c r="A2" t="s"><v>2</v></c>');
    expect(sheet).toContain('<c r="B2"><v>12</v></c>');
    // An empty text is still a text cell, as it always was.
    expect(sheet).toContain('<c r="A3" t="s"><v>3</v></c>');
    expect(sheet).toContain('<dimension ref="A1:B3"/>');
  });

  it('round-trips text, numbers, empty cells and empty rows', () => {
    const rows = [
      ['Export Period Start', '2026-07-01'],
      [],
      ['Product Name', 'Amount'],
      ['Café & Co. <GmbH> "Premium" \'Plus\'', 1234.5],
      ['  spaces at both ends  ', -0.01],
      ['two  spaces', 0],
      ['line one\nline two', 1e-7],
      [null, 'after a gap'],
    ];

    expect(readXlsxValues(writeXlsx([{ name: 'Summary', rows }])).get('Summary')).toEqual([
      ['Export Period Start', '2026-07-01'],
      [],
      ['Product Name', 'Amount'],
      ['Café & Co. <GmbH> "Premium" \'Plus\'', 1234.5],
      ['  spaces at both ends  ', -0.01],
      ['two  spaces', 0],
      ['line one\nline two', 1e-7],
      [null, 'after a gap'],
    ]);
  });

  it('keeps the order and names of the sheets', () => {
    const xlsx = writeXlsx(['Summary', 'Weekly', 'Monthly', 'Yearly'].map((name) => ({ name, rows: [[name]] })));
    expect([...readXlsx(xlsx).keys()]).toEqual(['Summary', 'Weekly', 'Monthly', 'Yearly']);
  });

  it('stores each distinct text once', () => {
    const xlsx = writeXlsx([{ name: 'Sheet1', rows: [['0', '0', '0'], ['0', 'x']] }]);
    expect(partsOf(xlsx).get('xl/sharedStrings.xml')).toContain('count="5" uniqueCount="2"');
  });

  it('declares every part it writes and every relationship target exists', () => {
    const parts = partsOf(writeXlsx([{ name: 'A', rows: [[1]] }, { name: 'B', rows: [['b']] }]));
    const contentTypes = parts.get('[Content_Types].xml')!;
    for (const name of parts.keys()) {
      if (name.endsWith('.rels') || name === '[Content_Types].xml') continue;
      expect(contentTypes, name).toContain(`PartName="/${name}"`);
    }
    const targets = [
      ...[...parts.get('_rels/.rels')!.matchAll(/Target="([^"]+)"/g)].map((match) => match[1]!),
      ...[...parts.get('xl/_rels/workbook.xml.rels')!.matchAll(/Target="([^"]+)"/g)].map((match) => `xl/${match[1]}`),
    ];
    for (const target of targets) expect(parts.has(target), target).toBe(true);
  });

  it('puts the content-type part first', () => {
    expect(new AdmZip(writeXlsx([{ name: 'A', rows: [[1]] }])).getEntries()[0]!.entryName).toBe(
      '[Content_Types].xml',
    );
  });

  it('replaces characters XML cannot carry with a space', () => {
    const xlsx = writeXlsx([{ name: 'A', rows: [['bell\u0007 and \ud800 lone surrogate']] }]);
    expect(readXlsx(xlsx).get('A')).toEqual([['bell  and   lone surrogate']]);
  });

  it('refuses values a spreadsheet cannot hold', () => {
    expect(() => writeXlsx([{ name: 'A', rows: [[Number.NaN]] }])).toThrow(/A!A1 holds NaN/);
    expect(() => writeXlsx([{ name: 'A', rows: [[1, Infinity]] }])).toThrow(/A!B1 holds Infinity/);
  });

  it('refuses invalid and duplicate sheet names', () => {
    expect(() => writeXlsx([])).toThrow(/at least one sheet/);
    expect(() => writeXlsx([{ name: 'a/b', rows: [] }])).toThrow(/not a valid sheet name/);
    expect(() => writeXlsx([{ name: 'x'.repeat(32), rows: [] }])).toThrow(/not a valid sheet name/);
    expect(() => writeXlsx([{ name: 'Sheet', rows: [] }, { name: 'SHEET', rows: [] }])).toThrow(/used twice/);
  });

  it('names columns past Z', () => {
    expect([1, 26, 27, 52, 53, 702, 703].map(columnName)).toEqual(['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA']);
  });
});

/** A workbook assembled by hand, in the shapes other programs write. */
function foreignWorkbook(options: {
  sheet: string;
  sharedStrings?: string;
  workbookPath?: string;
  /** The relationship target, relative to the workbook's folder. */
  sheetTarget?: string;
  /** Where the sheet is stored, when the target is not already normalised. */
  sheetPath?: string;
}): Buffer {
  const workbookPath = options.workbookPath ?? 'xl/workbook.xml';
  const folder = workbookPath.slice(0, workbookPath.lastIndexOf('/') + 1);
  const sheetTarget = options.sheetTarget ?? 'worksheets/sheet1.xml';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const entries = [
    {
      name: '_rels/.rels',
      xml: `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="/${workbookPath}"/></Relationships>`,
    },
    {
      name: workbookPath,
      xml: `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${rel}"><sheets><sheet name="Data &amp; More" sheetId="7" r:id="rId9"/></sheets></workbook>`,
    },
    {
      name: `${folder}_rels/${workbookPath.slice(folder.length)}.rels`,
      xml:
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        `<Relationship Id="rId9" Type="${rel}/worksheet" Target="${sheetTarget}"/>` +
        `<Relationship Id="rId2" Type="${rel}/sharedStrings" Target="sharedStrings.xml"/>` +
        '</Relationships>',
    },
    { name: `${folder}sharedStrings.xml`, xml: options.sharedStrings ?? '<sst/>' },
    { name: options.sheetPath ?? `${folder}${sheetTarget}`, xml: options.sheet },
  ];
  return buildZip(entries.map(({ name, xml }) => ({ name, content: Buffer.from(xml, 'utf8') })));
}

const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';

describe('reading workbooks written by other programs', () => {
  it('reads shared, inline and rich-text strings, leaving out phonetic hints', () => {
    const xlsx = foreignWorkbook({
      sharedStrings:
        `<sst ${MAIN} count="2" uniqueCount="2">` +
        '<si><t>Rechnungsnummer</t></si>' +
        '<si><r><rPr><b/></rPr><t>Erl</t></r><r><t xml:space="preserve">öskonto </t></r><rPh sb="0" eb="1"><t>ignored</t></rPh></si>' +
        '</sst>',
      sheet:
        `<worksheet ${MAIN}><sheetData><row r="1">` +
        '<c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c>' +
        '<c r="C1" t="inlineStr"><is><t>KOST1 &lt;inline&gt;</t></is></c>' +
        '</row></sheetData></worksheet>',
    });
    expect(readXlsx(xlsx).get('Data & More')).toEqual([['Rechnungsnummer', 'Erlöskonto ', 'KOST1 <inline>']]);
  });

  it('places cells by their reference and fills the gaps', () => {
    const xlsx = foreignWorkbook({
      sheet:
        `<worksheet ${MAIN}><sheetData>` +
        '<row r="2"><c r="C2"><v>3</v></c></row>' +
        '<row r="4" spans="1:3"><c r="A4"><v>1</v></c><c><v>2</v></c></row>' +
        '</sheetData></worksheet>',
    });
    expect(readXlsx(xlsx).get('Data & More')).toEqual([[], ['', '', '3'], [], ['1', '2']]);
  });

  it('reads numbers in any notation, booleans, errors and the cached result of a formula', () => {
    const xlsx = foreignWorkbook({
      sheet:
        `<worksheet ${MAIN}><sheetData><row r="1">` +
        '<c r="A1"><v>46231</v></c><c r="B1"><v>1.2E-2</v></c><c r="C1" t="n"><v>149.50</v></c>' +
        '<c r="D1" t="b"><v>1</v></c><c r="E1" t="e"><v>#N/A</v></c>' +
        '<c r="F1"><f>SUM(A1:C1)</f><v>46380.512</v></c><c r="G1" t="str"><f>"x"&amp;"y"</f><v>xy</v></c>' +
        '</row></sheetData></worksheet>',
    });
    expect(readXlsx(xlsx).get('Data & More')).toEqual([
      ['46231', '0.012', '149.5', 'true', '#N/A', '46380.512', 'xy'],
    ]);
  });

  it('counts a cell without a value as part of the row', () => {
    // POI writes styled empty cells like this; the row then runs up to that cell.
    const xlsx = foreignWorkbook({
      sheet: `<worksheet ${MAIN}><sheetData><row r="1"><c r="A1"><v>1</v></c><c r="C1" s="1"/></row></sheetData></worksheet>`,
    });
    expect(readXlsxValues(xlsx).get('Data & More')).toEqual([[1, null, null]]);
    expect(readXlsx(xlsx).get('Data & More')).toEqual([['1', '', '']]);
  });

  it('accepts a namespace prefix on every element', () => {
    const xlsx = foreignWorkbook({
      sharedStrings: '<x:sst xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:si><x:t>prefixed</x:t></x:si></x:sst>',
      sheet:
        '<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData>' +
        '<x:row r="1"><x:c r="A1" t="s"><x:v>0</x:v></x:c><x:c r="B1"><x:v>5</x:v></x:c></x:row>' +
        '</x:sheetData></x:worksheet>',
    });
    expect(readXlsx(xlsx).get('Data & More')).toEqual([['prefixed', '5']]);
  });

  it('finds the parts through the relationships rather than by fixed names', () => {
    const xlsx = foreignWorkbook({
      workbookPath: 'book/main.xml',
      sheetTarget: '../sheets/../book/data/first.xml',
      sheetPath: 'book/data/first.xml',
      sheet: `<worksheet ${MAIN}><sheetData><row r="1"><c r="A1"><v>42</v></c></row></sheetData></worksheet>`,
    });
    expect(readXlsx(xlsx).get('Data & More')).toEqual([['42']]);
  });

  it('decodes character references and CDATA, and normalises line ends', () => {
    const xlsx = foreignWorkbook({
      sharedStrings: `<sst ${MAIN}><si><t>&#252;ber &#x20AC; &amp;&#13;<![CDATA[<raw & text>]]>a\r\nb</t></si></sst>`,
      sheet: `<worksheet ${MAIN}><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData></worksheet>`,
    });
    expect(readXlsx(xlsx).get('Data & More')).toEqual([['über € &\r<raw & text>a\nb']]);
  });

  it('rejects a file without a workbook part', () => {
    const notAWorkbook = buildZip([{ name: 'readme.txt', content: Buffer.from('hello') }]);
    expect(() => readXlsx(notAWorkbook)).toThrow(/Not a spreadsheet/);
  });
});
