/**
 * Amount formatting for DATEV and the XLSX reports.
 *
 * DATEV expects German number formatting (comma as decimal separator, no thousands
 * separator) and never a sign — direction is expressed through the Soll/Haben marker.
 */

/**
 * Currencies Stripe reports without decimal digits. Amounts for these are already
 * whole units, not minor units.
 *
 * @see https://docs.stripe.com/currencies#zero-decimal
 */
const ZERO_DECIMAL_CURRENCIES = new Set([
  'bif', 'clp', 'djf', 'gnf', 'jpy', 'kmf', 'krw', 'mga', 'pyg', 'rwf',
  'ugx', 'vnd', 'vuv', 'xaf', 'xof', 'xpf',
]);

/**
 * Currencies Stripe charges in minor units of 1000 (three decimal digits), but which
 * must be rounded to the nearest ten for the amount to be accepted.
 *
 * @see https://docs.stripe.com/currencies#three-decimal
 */
const THREE_DECIMAL_CURRENCIES = new Set(['bhd', 'jod', 'kwd', 'omr', 'tnd']);

/** Number of decimal digits a currency uses. */
export function currencyDecimals(currency: string): number {
  const code = currency.toLowerCase();
  if (ZERO_DECIMAL_CURRENCIES.has(code)) return 0;
  if (THREE_DECIMAL_CURRENCIES.has(code)) return 3;
  return 2;
}

/** Converts a Stripe integer amount into major units (e.g. 17731 EUR cents -> 177.31). */
export function toMajorUnits(amount: number, currency: string): number {
  return amount / 10 ** currencyDecimals(currency);
}

/**
 * Formats an amount for a DATEV `Umsatz` field: absolute value, comma decimal separator,
 * always two decimals. The sign belongs into `Soll-/Haben-Kennzeichen`.
 */
export function formatUmsatz(amount: number, currency = 'eur'): string {
  const major = Math.abs(toMajorUnits(amount, currency));
  return major.toFixed(2).replace('.', ',');
}

/** Same as {@link formatUmsatz} but for an amount already expressed in major units. */
export function formatUmsatzMajor(amount: number): string {
  return Math.abs(amount).toFixed(2).replace('.', ',');
}

/**
 * Formats an exchange rate for the DATEV `Kurs` field: up to six decimals, comma
 * separator, trailing zeros stripped.
 */
export function formatKurs(rate: number): string {
  return stripTrailingZeros(rate.toFixed(6)).replace('.', ',');
}

/**
 * Formats the `Netto` column of the PRAP sheet: up to five decimals, comma separator,
 * trailing zeros and a trailing separator removed (`149`, `29`, `128,44828`).
 */
export function formatDecimal5(value: number): string {
  return stripTrailingZeros(value.toFixed(5)).replace('.', ',');
}

/**
 * Formats a deferred amount — the `Rest` column and the monthly allocations.
 *
 * Always five decimals, even when the value is whole: the reference sheet writes `29,00000`
 * in a month column while the very same amount appears as `29` under `Netto`. The two
 * columns really are formatted differently.
 */
export function formatDeferral(value: number): string {
  return value.toFixed(5).replace('.', ',');
}

/**
 * Rounds half away from zero to `digits` decimals.
 *
 * Multiplying by a power of ten first would round 2.675 down, because the double nearest
 * to it is 2.67499999999999982. Shifting the exponent through the decimal string sidesteps
 * that: `Number('2.675e2')` is exactly 267.5. Rounding the magnitude and restoring the sign
 * afterwards keeps −2.675 symmetric with 2.675, which `Math.round` alone does not.
 */
export function round(value: number, digits: number): number {
  if (!Number.isFinite(value)) return value;
  const magnitude = Math.abs(value);
  const text = String(magnitude);
  // Very large or very small magnitudes serialise in exponential notation, which cannot be
  // shifted this way. They are far outside any money amount, so the plain form will do.
  if (text.includes('e') || text.includes('E')) {
    const factor = 10 ** digits;
    return Math.sign(value) * (Math.round(magnitude * factor) / factor);
  }
  const shifted = Math.round(Number(`${text}e${digits}`));
  return (value < 0 ? -1 : 1) * Number(`${shifted}e-${digits}`);
}

function stripTrailingZeros(fixed: string): string {
  if (!fixed.includes('.')) return fixed;
  return fixed.replace(/0+$/, '').replace(/\.$/, '');
}
