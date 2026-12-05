/** Escape text before it is placed inside print-window HTML. */
export const escapeHtml = (value: unknown) =>
  String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");

/**
 * Open a blank window to print into, or null when the browser blocks it. Do not pass "noopener" to window.open:
 * it then returns null even on success. The link back to this page is cut by hand instead.
 */
export function openPrintWindow(): Window | null {
  const popup = window.open("", "_blank");
  if (popup) popup.opener = null;
  return popup;
}
