import type { ProductGLDefaults } from "../api";
import type { FormState } from "./form";

const FIELDS = ["openingGLId", "closingPLGLId", "closingBSGLId", "purchaseGLId", "purchaseReturnGLId", "salesGLId", "salesReturnGLId"] as const;

/**
 * The GL Setup ledgers filled into a new Stock or Bundle product. Only blank fields, or ones still holding the previous default,
 * are touched, so a ledger picked by hand is kept. `applied` is what to pass as `previous` next time.
 */
export function fillProductLedgers(defaults: ProductGLDefaults | null, form: FormState, previous: Record<string, string>): { form: FormState; applied: Record<string, string> } {
  const type = String(form.type ?? "STOCK");
  if (!defaults?.autoFill || (type !== "STOCK" && type !== "BUNDLE")) return { form, applied: previous };
  const source: Partial<ProductGLDefaults["stock"]> = type === "STOCK" ? defaults.stock : { salesGLId: defaults.stock.salesGLId };
  const next = { ...form }, applied: Record<string, string> = {};
  for (const key of FIELDS) {
    applied[key] = source[key] == null ? "" : String(source[key]);
    const current = String(form[key] ?? "");
    if (!current || current === (previous[key] ?? "")) next[key] = applied[key];
  }
  return { form: next, applied };
}
