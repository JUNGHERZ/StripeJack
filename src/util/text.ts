/**
 * Text helpers for DATEV fields.
 */

/**
 * DATEV truncates `Buchungstext` at 60 characters. The reference export relies on this:
 * `Musterhaus & Kollegen - StBG PartG mbB` is cut to `…StBG Part` at exactly 60.
 */
export const BUCHUNGSTEXT_MAX = 60;

/** `Belegfeld 1` (document/invoice number) holds at most 36 characters. */
export const BELEGFELD1_MAX = 36;

/** Truncates to `max` characters without adding an ellipsis, matching DATEV behaviour. */
export function truncate(value: string, max: number): string {
  return value.length <= max ? value : value.slice(0, max);
}

/** Truncates a booking text to the DATEV limit. */
export function buchungstext(value: string): string {
  return truncate(value, BUCHUNGSTEXT_MAX);
}

/**
 * Joins the parts of a booking text with the separator used by the reference export
 * and truncates the result.
 */
export function joinBuchungstext(parts: (string | null | undefined)[]): string {
  return buchungstext(parts.filter((part): part is string => Boolean(part && part.trim())).join(' - '));
}

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

/**
 * Collapses whitespace and strips control characters.
 *
 * Semicolons and quotes are left alone: fields are quoted and embedded quotes are doubled
 * by the writer, so both survive the round trip. Newlines would not, which is why they go.
 */
export function sanitize(value: string): string {
  // Runs of spaces are left as they are: they occur inside customer names, and collapsing
  // them would silently change what the document says.
  return value.replace(CONTROL_CHARS, ' ').trim();
}

/** Escapes text for XML content and attribute values alike. */
export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
