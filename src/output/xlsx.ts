/**
 * Writes and reads the two spreadsheets in the export.
 *
 * Both reports are plain tables — text and numbers, no formulas, no formatting — so the
 * writer produces the handful of XML parts an XLSX file needs and nothing more. The reader
 * is its counterpart for `verify`: it turns any workbook, including ones written by other
 * programs, into rows of cell text.
 *
 * Up to 1.1.2 both directions went through exceljs. Its last release dates from 2023, and it
 * pins a version of `uuid` with a published advisory that every installation inherited.
 */

import AdmZip from 'adm-zip';
import { escapeXml } from '../util/text.js';
import { buildZip, type ZipEntry } from './zip.js';

/** A cell: text, a number, or `null` for an empty cell. */
export type Cell = string | number | null;

export interface Sheet {
  name: string;
  rows: Cell[][];
}

const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const DOC_REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const RELATIONSHIP = {
  officeDocument: `${DOC_REL_NS}/officeDocument`,
  worksheet: `${DOC_REL_NS}/worksheet`,
  styles: `${DOC_REL_NS}/styles`,
  sharedStrings: `${DOC_REL_NS}/sharedStrings`,
  extendedProperties: `${DOC_REL_NS}/extended-properties`,
  coreProperties: `${PKG_REL_NS}/metadata/core-properties`,
};

const CONTENT_TYPE = {
  relationships: 'application/vnd.openxmlformats-package.relationships+xml',
  workbook: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
  worksheet: 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml',
  styles: 'application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml',
  sharedStrings: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml',
  coreProperties: 'application/vnd.openxmlformats-package.core-properties+xml',
  extendedProperties: 'application/vnd.openxmlformats-officedocument.extended-properties+xml',
};

/**
 * The smallest stylesheet spreadsheet programs accept without complaint: one font, the two
 * fills every workbook has to start with, one border and the "Normal" cell style.
 */
const STYLES =
  `<styleSheet xmlns="${MAIN_NS}">` +
  '<fonts count="1"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill>' +
  '<fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>';

// ----------------------------------------------------------------------------------------
// Writing

/**
 * Builds an XLSX file. Text goes into the shared-string table and numbers are stored as
 * bare values without a number format — the representation the reports have always had.
 */
export function writeXlsx(sheets: Sheet[], created: Date = new Date()): Buffer {
  if (sheets.length === 0) throw new Error('A workbook needs at least one sheet');
  checkSheetNames(sheets.map((sheet) => sheet.name));

  const strings = new SharedStrings();
  const worksheets = sheets.map((sheet) => worksheetXml(sheet, strings));

  const parts: ZipEntry[] = [
    xmlPart('[Content_Types].xml', contentTypesXml(sheets.length)),
    xmlPart('_rels/.rels', rootRelationshipsXml()),
    xmlPart('docProps/app.xml', appXml()),
    xmlPart('docProps/core.xml', coreXml(created)),
    xmlPart('xl/workbook.xml', workbookXml(sheets)),
    xmlPart('xl/_rels/workbook.xml.rels', workbookRelationshipsXml(sheets.length)),
    xmlPart('xl/styles.xml', STYLES),
    xmlPart('xl/sharedStrings.xml', strings.toXml()),
    ...worksheets.map((xml, index) => xmlPart(`xl/worksheets/sheet${index + 1}.xml`, xml)),
  ];
  return buildZip(parts, created);
}

/** 1 → `A`, 26 → `Z`, 27 → `AA`. */
export function columnName(column: number): string {
  let name = '';
  for (let rest = column; rest > 0; rest = Math.floor((rest - 1) / 26)) {
    name = String.fromCharCode(65 + ((rest - 1) % 26)) + name;
  }
  return name;
}

function xmlPart(name: string, body: string): ZipEntry {
  return { name, content: Buffer.from(DECLARATION + body, 'utf8') };
}

/** Excel's rules: 1 to 31 characters, none of `: \ / ? * [ ]`, unique regardless of case. */
function checkSheetNames(names: string[]): void {
  const seen = new Set<string>();
  for (const name of names) {
    if (name.length === 0 || name.length > 31 || /[:\\/?*[\]]/.test(name) || /^'|'$/.test(name)) {
      throw new Error(`"${name}" is not a valid sheet name`);
    }
    const key = name.toLowerCase();
    if (seen.has(key)) throw new Error(`The sheet name "${name}" is used twice`);
    seen.add(key);
  }
}

function worksheetXml(sheet: Sheet, strings: SharedStrings): string {
  const rows: string[] = [];
  let lastRow = 0;
  let lastColumn = 0;

  sheet.rows.forEach((cells, rowIndex) => {
    const rowNumber = rowIndex + 1;
    const xml: string[] = [];
    cells.forEach((value, columnIndex) => {
      if (value === null || value === undefined) return;
      const reference = `${columnName(columnIndex + 1)}${rowNumber}`;
      if (typeof value === 'number') {
        if (!Number.isFinite(value)) {
          throw new Error(`Cell ${sheet.name}!${reference} holds ${value}, which a spreadsheet cannot store`);
        }
        xml.push(`<c r="${reference}"><v>${value}</v></c>`);
      } else {
        xml.push(`<c r="${reference}" t="s"><v>${strings.indexOf(value)}</v></c>`);
      }
      lastColumn = Math.max(lastColumn, columnIndex + 1);
    });
    if (xml.length === 0) return;
    rows.push(`<row r="${rowNumber}">${xml.join('')}</row>`);
    lastRow = rowNumber;
  });

  const dimension = lastRow === 0 ? 'A1' : `A1:${columnName(lastColumn)}${lastRow}`;
  return (
    `<worksheet xmlns="${MAIN_NS}" xmlns:r="${DOC_REL_NS}">` +
    `<dimension ref="${dimension}"/><sheetData>${rows.join('')}</sheetData></worksheet>`
  );
}

/** The workbook-wide string table: every distinct text is stored once. */
class SharedStrings {
  private readonly positions = new Map<string, number>();
  private readonly values: string[] = [];
  private uses = 0;

  indexOf(value: string): number {
    this.uses++;
    let position = this.positions.get(value);
    if (position === undefined) {
      position = this.values.length;
      this.values.push(value);
      this.positions.set(value, position);
    }
    return position;
  }

  toXml(): string {
    const items = this.values.map((value) => `<si>${textElement(value)}</si>`).join('');
    return `<sst xmlns="${MAIN_NS}" count="${this.uses}" uniqueCount="${this.values.length}">${items}</sst>`;
  }
}

/**
 * Characters XML 1.0 cannot carry at all, not even escaped: most control characters and
 * unpaired surrogates. They become a space, as they do in the CSV files.
 */
// eslint-disable-next-line no-control-regex
const NOT_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

function textElement(value: string): string {
  const text = escapeXml(value.replace(NOT_XML, ' '));
  // Without the marker, readers may trim leading and trailing whitespace.
  return /^\s|\s$|\s\s|[\t\n\r]/.test(value) ? `<t xml:space="preserve">${text}</t>` : `<t>${text}</t>`;
}

function contentTypesXml(sheetCount: number): string {
  const override = (part: string, type: string) => `<Override PartName="${part}" ContentType="${type}"/>`;
  const worksheets = Array.from({ length: sheetCount }, (_, index) =>
    override(`/xl/worksheets/sheet${index + 1}.xml`, CONTENT_TYPE.worksheet),
  );
  return (
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    `<Default Extension="rels" ContentType="${CONTENT_TYPE.relationships}"/>` +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    override('/xl/workbook.xml', CONTENT_TYPE.workbook) +
    worksheets.join('') +
    override('/xl/styles.xml', CONTENT_TYPE.styles) +
    override('/xl/sharedStrings.xml', CONTENT_TYPE.sharedStrings) +
    override('/docProps/core.xml', CONTENT_TYPE.coreProperties) +
    override('/docProps/app.xml', CONTENT_TYPE.extendedProperties) +
    '</Types>'
  );
}

function relationshipXml(id: string, type: string, target: string): string {
  return `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`;
}

function rootRelationshipsXml(): string {
  return (
    `<Relationships xmlns="${PKG_REL_NS}">` +
    relationshipXml('rId1', RELATIONSHIP.officeDocument, 'xl/workbook.xml') +
    relationshipXml('rId2', RELATIONSHIP.coreProperties, 'docProps/core.xml') +
    relationshipXml('rId3', RELATIONSHIP.extendedProperties, 'docProps/app.xml') +
    '</Relationships>'
  );
}

function workbookRelationshipsXml(sheetCount: number): string {
  const worksheets = Array.from({ length: sheetCount }, (_, index) =>
    relationshipXml(`rId${index + 1}`, RELATIONSHIP.worksheet, `worksheets/sheet${index + 1}.xml`),
  );
  return (
    `<Relationships xmlns="${PKG_REL_NS}">` +
    worksheets.join('') +
    relationshipXml(`rId${sheetCount + 1}`, RELATIONSHIP.styles, 'styles.xml') +
    relationshipXml(`rId${sheetCount + 2}`, RELATIONSHIP.sharedStrings, 'sharedStrings.xml') +
    '</Relationships>'
  );
}

function workbookXml(sheets: Sheet[]): string {
  const entries = sheets.map(
    (sheet, index) => `<sheet name="${escapeXml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
  );
  return (
    `<workbook xmlns="${MAIN_NS}" xmlns:r="${DOC_REL_NS}">` +
    `<bookViews><workbookView/></bookViews><sheets>${entries.join('')}</sheets></workbook>`
  );
}

function appXml(): string {
  return (
    '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">' +
    '<Application>StripeJack</Application></Properties>'
  );
}

function coreXml(created: Date): string {
  const stamp = created.toISOString().replace(/\.\d{3}Z$/, 'Z');
  return (
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
    'xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${stamp}</dcterms:created>` +
    `<dcterms:modified xsi:type="dcterms:W3CDTF">${stamp}</dcterms:modified>` +
    '</cp:coreProperties>'
  );
}

// ----------------------------------------------------------------------------------------
// Reading

/** A cell as read back: text, number, boolean, or `null` when it has no value. */
export type CellValue = string | number | boolean | null;

/**
 * Reads every sheet into rows of cell text, in workbook order.
 *
 * The shape is the one `verify` has always compared: a sheet runs from row 1 to its last
 * row, a row from column A to its last cell. A missing or empty cell is `''`, a number its
 * shortest decimal form, a boolean `true` or `false`, a formula its cached result.
 */
export function readXlsx(content: Buffer): Map<string, string[][]> {
  const sheets = new Map<string, string[][]>();
  for (const [name, rows] of readXlsxValues(content)) {
    sheets.set(
      name,
      rows.map((row) => row.map((value) => (value === null ? '' : String(value)))),
    );
  }
  return sheets;
}

/** Like {@link readXlsx}, but keeps each cell's type. */
export function readXlsxValues(content: Buffer): Map<string, CellValue[][]> {
  const zip = new AdmZip(content);
  const readPart = (path: string): string | null => zip.getEntry(path)?.getData().toString('utf8') ?? null;

  // Matching on the end of the type also accepts the Strict variant of the format, whose
  // relationship types live under a different namespace.
  const workbookPath =
    relationships(readPart('_rels/.rels'), '').find((rel) => rel.type.endsWith('/officeDocument'))
      ?.target ?? 'xl/workbook.xml';
  const workbook = readPart(workbookPath);
  if (workbook === null) throw new Error(`Not a spreadsheet: ${workbookPath} is missing`);

  const folder = workbookPath.slice(0, workbookPath.lastIndexOf('/') + 1);
  const workbookRels = relationships(
    readPart(`${folder}_rels/${workbookPath.slice(folder.length)}.rels`),
    folder,
  );
  const stringsPath = workbookRels.find((rel) => rel.type.endsWith('/sharedStrings'))?.target;
  const strings = stringsPath ? sharedStrings(readPart(stringsPath) ?? '') : [];

  const sheets = new Map<string, CellValue[][]>();
  for (const sheet of elements(workbook, 'sheet')) {
    const attributes = parseAttributes(sheet.attributes);
    const name = attributes.get('name');
    const id = [...attributes].find(([key]) => key === 'r:id' || key.endsWith(':id'))?.[1];
    const target = workbookRels.find((rel) => rel.id === id)?.target;
    if (name === undefined || target === undefined) continue;
    sheets.set(name, worksheetRows(readPart(target) ?? '', strings));
  }
  return sheets;
}

interface Element {
  attributes: string;
  /** `null` for an element written as `<name/>`. */
  body: string | null;
}

const ELEMENT_PATTERNS = new Map<string, RegExp>();

/**
 * Finds the elements with the given local name, with or without a namespace prefix. The
 * elements looked up here never nest inside themselves, so the first closing tag ends one.
 * Attribute values are matched as quoted strings, so a `>` inside one does no harm.
 */
function elements(xml: string, name: string): Element[] {
  let pattern = ELEMENT_PATTERNS.get(name);
  if (!pattern) {
    const tag = `(?:[\\w.-]+:)?${name}`;
    pattern = new RegExp(
      `<${tag}((?:\\s+[^\\s=/>]+\\s*=\\s*(?:"[^"]*"|'[^']*'))*)\\s*(?:/>|>([\\s\\S]*?)</${tag}\\s*>)`,
      'g',
    );
    ELEMENT_PATTERNS.set(name, pattern);
  }
  return [...xml.matchAll(pattern)].map((match) => ({ attributes: match[1] ?? '', body: match[2] ?? null }));
}

function parseAttributes(source: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const match of source.matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    attributes.set(match[1]!, decodeText(match[2] ?? match[3] ?? ''));
  }
  return attributes;
}

const NAMED_ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

/** Undoes XML escaping, including CDATA sections, and normalises line ends as parsers do. */
function decodeText(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, text: string) => escapeXml(text))
    .replace(/\r\n?/g, '\n')
    .replace(/&(?:#(\d+)|#x([0-9a-fA-F]+)|([a-z]+));/g, (match, decimal?: string, hex?: string, name?: string) => {
      if (name !== undefined) return NAMED_ENTITIES[name] ?? match;
      const codePoint = decimal !== undefined ? Number(decimal) : parseInt(hex ?? '', 16);
      return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : match;
    });
}

interface Relationship {
  id: string;
  type: string;
  target: string;
}

/** Reads a relationships part; targets are resolved against the folder of their source. */
function relationships(xml: string | null, folder: string): Relationship[] {
  if (xml === null) return [];
  return elements(xml, 'Relationship').map((element) => {
    const attributes = parseAttributes(element.attributes);
    return {
      id: attributes.get('Id') ?? '',
      type: attributes.get('Type') ?? '',
      target: resolvePath(folder, attributes.get('Target') ?? ''),
    };
  });
}

function resolvePath(folder: string, target: string): string {
  const resolved: string[] = [];
  for (const segment of (target.startsWith('/') ? target.slice(1) : folder + target).split('/')) {
    if (segment === '..') resolved.pop();
    else if (segment !== '.' && segment !== '') resolved.push(segment);
  }
  return resolved.join('/');
}

function sharedStrings(xml: string): string[] {
  return elements(xml, 'si').map((item) => richText(item.body ?? ''));
}

/** The text of a string item: all of its runs, without the phonetic hints (`rPh`). */
function richText(body: string): string {
  const runs = body.replace(/<(?:[\w.-]+:)?rPh\b[\s\S]*?<\/(?:[\w.-]+:)?rPh\s*>/g, '');
  return elements(runs, 't')
    .map((text) => decodeText(text.body ?? ''))
    .join('');
}

function worksheetRows(xml: string, strings: string[]): CellValue[][] {
  const sheetData = elements(xml, 'sheetData')[0]?.body ?? '';
  const rows: CellValue[][] = [];
  let rowNumber = 0;

  for (const row of elements(sheetData, 'row')) {
    const declared = Number(parseAttributes(row.attributes).get('r'));
    rowNumber = Number.isInteger(declared) && declared > 0 ? declared : rowNumber + 1;

    const cells: CellValue[] = [];
    let column = 0;
    for (const cell of elements(row.body ?? '', 'c')) {
      const attributes = parseAttributes(cell.attributes);
      column = columnNumber(attributes.get('r') ?? '') || column + 1;
      cells[column - 1] = cellValue(attributes.get('t'), cell.body ?? '', strings);
    }
    rows[rowNumber - 1] = Array.from(cells, (value) => value ?? null);
  }

  return Array.from(rows, (row) => row ?? []);
}

/** The column of a cell reference such as `AB12`; 0 when there is none. */
function columnNumber(reference: string): number {
  let column = 0;
  for (const char of reference.toUpperCase()) {
    const code = char.charCodeAt(0);
    if (code < 65 || code > 90) break;
    column = column * 26 + (code - 64);
  }
  return column;
}

function cellValue(type: string | undefined, body: string, strings: string[]): CellValue {
  if (type === 'inlineStr') {
    const inline = elements(body, 'is')[0]?.body;
    return inline ? richText(inline) : '';
  }

  const raw = elements(body, 'v')[0]?.body;
  if (raw === undefined || raw === null) return null;
  const value = decodeText(raw);

  switch (type) {
    case 's':
      return strings[Number(value)] ?? '';
    case 'b':
      return value.trim() === '1' || value.trim() === 'true';
    case 'str':
    case 'e':
    case 'd':
      return value;
    default: {
      if (value.trim() === '') return null;
      const number = Number(value);
      return Number.isNaN(number) ? value : number;
    }
  }
}
