import type { StockLedgerRow } from "../api";

// Both reports are worked out from the valued Stock Ledger rows, so their quantities and values agree with it.

/** Documents that count as using stock. Returns and reversals on these net off. Transfers, adjustments and purchase returns do not count. */
const USAGE = new Set(["sales-invoices", "sales-challans", "sales-returns", "stock-issue", "stock-issue-return", "stock-consumption"]);
export type Movement = "FAST" | "NORMAL" | "SLOW" | "NON_MOVING";
export type MovementRow = {
  productId: number; code: string; product: string; unit: string; group: string;
  used: number; closing: number; closingValue: number; turnover: number | null; coverDays: number | null; lastUsed: string | null; movement: Movement;
};

const round = (n: number) => Math.round(n * 1e6) / 1e6;
export const periodDays = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;

export function movementAnalysis(rows: StockLedgerRow[], days: number, fastDays: number, slowDays: number): MovementRow[] {
  const by = new Map<number, { first: StockLedgerRow; open: number; net: number; value: number; used: number; last: string | null }>();
  for (const r of rows) {
    const a = by.get(r.productId) ?? { first: r, open: 0, net: 0, value: 0, used: 0, last: null as string | null };
    by.set(r.productId, a);
    a.open += Number(r.openQty); a.net += Number(r.qty); a.value += Number(r.openValue ?? 0) + Number(r.value ?? 0);
    if (r.screen && USAGE.has(r.screen)) {
      a.used -= Number(r.qty);
      if (Number(r.qty) < 0 && (!a.last || r.date > a.last)) a.last = r.date;
    }
  }
  const out: MovementRow[] = [];
  for (const [productId, a] of by) {
    const used = round(a.used), closing = round(a.open + a.net), average = (a.open + closing) / 2;
    if (used <= 0 && closing === 0) continue;
    const coverDays = used > 0 ? Math.max(0, Math.round((closing * days) / used)) : null;
    const movement: Movement = coverDays === null ? "NON_MOVING" : coverDays <= fastDays ? "FAST" : coverDays > slowDays ? "SLOW" : "NORMAL";
    const f = a.first;
    out.push({
      productId, code: f.code, product: f.product, unit: f.unit, group: f.group, used, closing, closingValue: Math.round(a.value * 100) / 100,
      turnover: used > 0 && average > 0 ? used / average : null, coverDays, lastUsed: a.last, movement,
    });
  }
  return out;
}

export const adjustmentRows = (rows: StockLedgerRow[]) =>
  rows.filter((r) => r.screen === "stock-adjustment" || r.screen === "physical-stock").sort((a, b) => a.date.localeCompare(b.date) || a.docNo.localeCompare(b.docNo));
