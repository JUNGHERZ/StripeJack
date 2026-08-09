/**
 * Writes DATEV EXTF "Buchungsstapel" files (format 700, version 12).
 *
 * The reference export is UTF-8 without BOM and uses LF line endings — not the CP1252/CRLF
 * combination older DATEV documentation describes. Both are accepted on import; we match
 * the reference so generated files can be diffed against it.
 */

import { EXTF_COLUMNS } from './extf-columns.js';
import { formatCompactDate, formatExtfTimestamp } from '../util/date.js';
import type { Period } from '../util/date.js';
import type { DatevConfig } from '../config/types.js';

/** One booking record. Keys are column names; anything omitted is written as empty. */
export type BookingRow = Partial<Record<(typeof EXTF_COLUMNS)[number], string>>;

/** Columns that carry numbers and therefore must not be quoted. */
const NUMERIC_COLUMNS = new Set<string>([
  "Umsatz",
  "Kurs",
  "Basisumsatz",
  "Konto",
  "Gegenkonto (ohne BU-Schlüssel)",
  "Belegdatum",
  "Skonto",
  "Postensperre",
  "Geschäftspartnerbank",
  "Sachverhalt",
  "Zinssperre",
  "KOST-Menge",
  "EU-Steuersatz (Bestimmung)",
  "Sachverhalt L+L",
  "Funktionsergänzung L+L",
  "BU 49 Hauptfunktiontyp",
  "BU 49 Hauptfunktionsnummer",
  "BU 49 Funktionsergänzung",
  "Stück",
  "Gewicht",
  "Zahlweise",
  "Veranlagungsjahr",
  "Zugeordnete Fälligkeit",
  "Skontotyp",
  "USt-Schlüssel (Anzahlungen)",
  "Sachverhalt L+L (Anzahlungen)",
  "EU-Steuersatz (Anzahlungen)",
  "Erlöskonto (Anzahlungen)",
  "KOST-Datum",
  "Skontosperre",
  "Beteiligtennummer",
  "Postensperre bis",
  "Kennzeichen SoBil-Buchung",
  "Festschreibung",
  "Leistungsdatum",
  "Datum Zuord. Steuerperiode",
  "Fälligkeit",
  "BVV-Position (Betriebsvermögensvergleich)",
]);

export interface HeaderOptions {
  datev: DatevConfig;
  period: Period;
  /** ISO 4217 code of the batch currency; one batch holds exactly one currency. */
  currency: string;
  /** Generation timestamp written into header field 6. */
  generatedAt: Date;
}

/**
 * Builds the 31-field EXTF header line.
 *
 * Field order is fixed by the format; see `docs/datev-format.md` for what each position
 * means.
 */
export function buildHeader(options: HeaderOptions): string {
  const { datev, period, currency, generatedAt } = options;
  // `DDMM` pairs the configured day with the year the period falls into. A full `YYYYMMDD`
  // is taken verbatim instead, which is how an existing reference export can be matched
  // when its fiscal year was pinned to a fixed date.
  const fiscalYearStart =
    datev.wirtschaftsjahrBeginn.length === 8
      ? datev.wirtschaftsjahrBeginn
      : `${period.from.getUTCFullYear()}${datev.wirtschaftsjahrBeginn}`;

  const fields: (string | number | null)[] = [
    q('EXTF'),                                  //  1 format marker
    700,                                        //  2 version
    21,                                         //  3 category: Buchungsstapel
    q('Buchungsstapel'),                        //  4 category name
    12,                                         //  5 format version
    formatExtfTimestamp(generatedAt),           //  6 created at
    null,                                       //  7 imported at
    q(''),                                      //  8 origin
    q(''),                                      //  9 exported by
    q(''),                                      // 10 imported by
    datev.berater,                              // 11 consultant number
    datev.mandant,                              // 12 client number
    fiscalYearStart,                            // 13 start of fiscal year
    datev.sachkontenlaenge,                     // 14 length of ledger account numbers
    formatCompactDate(period.from),             // 15 period start
    formatCompactDate(period.to),               // 16 period end
    q(datev.bezeichnung),                       // 17 batch label
    q(datev.diktat),                            // 18 dictation shorthand
    1,                                          // 19 booking type: financial accounting
    0,                                          // 20 accounting purpose
    0,                                          // 21 lock (0 = not locked)
    q(currency.toUpperCase()),                  // 22 batch currency
    null,                                       // 23 reserved
    q(''),                                      // 24 derivative marker
    null,                                       // 25 reserved
    null,                                       // 26 reserved
    q(datev.skr),                               // 27 chart of accounts
    null,                                       // 28 industry solution id
    null,                                       // 29 reserved
    q(''),                                      // 30 reserved
    q(datev.anwendung),                         // 31 generating application
  ];

  return fields.map((field) => (field === null ? '' : String(field))).join(';');
}

/** The column heading line. */
export function buildColumnHeader(): string {
  return EXTF_COLUMNS.join(';');
}

/**
 * Serialises one booking record into a CSV line.
 *
 * Unset text columns are written as an empty quoted string, unset numeric columns as
 * nothing at all — that is how DATEV distinguishes "no text" from "no number", and how
 * the reference export writes them.
 */
export function buildRow(row: BookingRow): string {
  return EXTF_COLUMNS.map((column) => {
    const numeric = NUMERIC_COLUMNS.has(column);
    const value = row[column];
    if (value === undefined || value === null || value === '') return numeric ? '' : q('');
    return numeric ? value : q(value);
  }).join(';');
}

/**
 * Assembles a complete EXTF file. Terminated with a newline, matching the reference
 * export.
 */
export function buildExtfFile(header: HeaderOptions, rows: BookingRow[]): string {
  const lines = [buildHeader(header), buildColumnHeader(), ...rows.map(buildRow)];
  return `${lines.join('\n')}\n`;
}

/**
 * Quotes a text field, doubling any embedded quote.
 *
 * `Beleglink` values look like `BEDI "guid"` and are written as `"BEDI ""guid"""` — the
 * reference export confirms EXTF uses the ordinary CSV escaping rule here.
 */
function q(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}
