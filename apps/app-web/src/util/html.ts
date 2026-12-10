/**
 * Shared HTML escaping for template strings inserted via innerHTML.
 */

/** Escapes text so it can be embedded in an HTML template literally. */
export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
