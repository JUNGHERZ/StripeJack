/**
 * Date handling.
 *
 * Everything is derived in UTC. This matches the reference export: invoice
 * `RE2026XX-0108` was created at 2026-07-09 22:00 UTC (10.07. in Europe/Berlin) and
 * carries `Belegdatum` 0907. Switching to a local timezone would shift bookings across
 * month boundaries and break the reconciliation with Stripe.
 */

/** A closed export period, both bounds inclusive, expressed as UTC calendar days. */
export interface Period {
  /** Inclusive start of the period, at 00:00:00.000 UTC. */
  from: Date;
  /** Inclusive end of the period, at 23:59:59.999 UTC. */
  to: Date;
}

const DAY_MS = 86_400_000;

/** Builds a period from two `YYYY-MM-DD` strings. */
export function periodFromDates(from: string, to: string): Period {
  const start = parseIsoDate(from);
  const end = parseIsoDate(to);
  if (end < start) throw new Error(`Period end ${to} is before start ${from}`);
  return { from: start, to: new Date(end.getTime() + DAY_MS - 1) };
}

/** Builds a period covering a whole month given as `YYYY-MM`. */
export function periodFromMonth(month: string): Period {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) throw new Error(`Invalid month "${month}", expected YYYY-MM`);
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  if (monthIndex < 0 || monthIndex > 11) throw new Error(`Invalid month "${month}"`);
  const from = new Date(Date.UTC(year, monthIndex, 1));
  const to = new Date(Date.UTC(year, monthIndex + 1, 1) - 1);
  return { from, to };
}

/** The last month that has fully elapsed relative to `now` — the default for cron runs. */
export function lastCompletedMonth(now: Date = new Date()): string {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const previous = new Date(Date.UTC(year, month - 1, 1));
  return `${previous.getUTCFullYear()}-${pad2(previous.getUTCMonth() + 1)}`;
}

/** Unix seconds of the period start — used for Stripe's `created[gte]`. */
export function periodStartUnix(period: Period): number {
  return Math.floor(period.from.getTime() / 1000);
}

/** Unix seconds just past the period end — used for Stripe's `created[lte]`. */
export function periodEndUnix(period: Period): number {
  return Math.floor(period.to.getTime() / 1000);
}

/** `YYYYMMDD`, as used in the export file names and the EXTF header. */
export function formatCompactDate(date: Date): string {
  return `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}`;
}

/** `YYYY-MM-DD`. */
export function formatIsoDate(date: Date): string {
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

/** `YYYY-MM`. */
export function formatMonth(date: Date): string {
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}`;
}

/** `YYYY` as a string. */
export function formatYear(date: Date): string {
  return String(date.getUTCFullYear());
}

/**
 * DATEV `Belegdatum`: day and month without a year (`DDMM`). The year is implied by the
 * period in the file header.
 */
export function formatBelegdatum(date: Date): string {
  return `${pad2(date.getUTCDate())}${pad2(date.getUTCMonth() + 1)}`;
}

/** EXTF header field 6: `YYYYMMDDHHMMSSmmm`. */
export function formatExtfTimestamp(date: Date): string {
  return (
    formatCompactDate(date) +
    pad2(date.getUTCHours()) +
    pad2(date.getUTCMinutes()) +
    pad2(date.getUTCSeconds()) +
    String(date.getUTCMilliseconds()).padStart(3, '0')
  );
}

/**
 * BEDI `document.xml` header date. The reference file carries nanosecond precision;
 * JavaScript only has milliseconds, so the remaining digits are zero-padded.
 */
export function formatBediTimestamp(date: Date): string {
  const base = date.toISOString().slice(0, 23);
  return `${base}000000`;
}

/** Converts a Unix timestamp in seconds to a `Date`. */
export function fromUnix(seconds: number): Date {
  return new Date(seconds * 1000);
}

/**
 * Excel serial date (1900 date system, as used by Excel and LibreOffice). Day 1 is
 * 1900-01-01; the offset accounts for Excel's fictional 1900-02-29.
 */
export function toExcelSerial(date: Date): number {
  const EXCEL_EPOCH_UTC = Date.UTC(1899, 11, 30);
  // Floor, not round: the serial names the calendar day, so an afternoon timestamp must
  // not be pulled forward to the next one.
  return Math.floor((date.getTime() - EXCEL_EPOCH_UTC) / DAY_MS);
}

/** Adds whole months in UTC, clamping to the last valid day of the target month. */
export function addMonths(date: Date, months: number): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  const target = new Date(Date.UTC(year, month + months, 1));
  const daysInTarget = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(day, daysInTarget)));
}

/** ISO-8601 week label such as `2026-W28`. */
export function formatIsoWeek(date: Date): string {
  const { year, week } = isoWeekParts(date);
  return `${year}-W${pad2(week)}`;
}

/** Monday of the ISO week containing `date`, at 00:00 UTC. */
export function isoWeekStart(date: Date): Date {
  const day = (date.getUTCDay() + 6) % 7; // Monday = 0
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - day));
}

/** Sunday of the ISO week containing `date`, at 00:00 UTC. */
export function isoWeekEnd(date: Date): Date {
  return new Date(isoWeekStart(date).getTime() + 6 * DAY_MS);
}

function isoWeekParts(date: Date): { year: number; week: number } {
  // Thursday of the current week determines the ISO year.
  const thursday = new Date(isoWeekStart(date).getTime() + 3 * DAY_MS);
  const year = thursday.getUTCFullYear();
  const firstThursday = new Date(Date.UTC(year, 0, 4));
  const firstWeekStart = isoWeekStart(firstThursday);
  const week = Math.round((thursday.getTime() - firstWeekStart.getTime()) / (7 * DAY_MS)) + 1;
  return { year, week };
}

function parseIsoDate(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new Error(`Invalid date "${value}", expected YYYY-MM-DD`);
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) throw new Error(`Invalid date "${value}"`);
  return date;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}
