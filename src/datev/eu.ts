/**
 * EU membership, for deciding between domestic, intra-community and third-country revenue.
 */

/**
 * ISO 3166-1 alpha-2 codes of EU member states, as of 2026-08.
 *
 * Northern Ireland (`XI`) is included because it remains within the EU VAT area for goods
 * under the Windsor Framework, while `GB` is a third country.
 */
export const EU_COUNTRIES: ReadonlySet<string> = new Set([
  'AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI',
  'FR', 'GR', 'HR', 'HU', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT',
  'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK',
  'XI',
]);

export function isEuCountry(country: string | null | undefined): boolean {
  return Boolean(country && EU_COUNTRIES.has(country.toUpperCase()));
}

/**
 * Standard VAT rates per member state, used to tell an OSS booking (foreign rate charged)
 * from a domestic-rate booking below the distance-selling threshold.
 *
 * Only the standard rate matters here; reduced rates are recognised by being materially
 * below the applicable standard rate.
 */
export const EU_STANDARD_VAT_RATES: Readonly<Record<string, number>> = {
  AT: 20, BE: 21, BG: 20, CY: 19, CZ: 21, DE: 19, DK: 25, EE: 24, ES: 21, FI: 25.5,
  FR: 20, GR: 24, HR: 25, HU: 27, IE: 23, IT: 22, LT: 21, LU: 17, LV: 21, MT: 18,
  NL: 21, PL: 23, PT: 23, RO: 21, SE: 25, SI: 22, SK: 23, XI: 20,
};

/** The standard VAT rate of a country, or `null` if it is not an EU member state. */
export function standardVatRate(country: string | null | undefined): number | null {
  if (!country) return null;
  return EU_STANDARD_VAT_RATES[country.toUpperCase()] ?? null;
}
