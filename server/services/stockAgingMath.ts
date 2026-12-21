import { ZERO, div, mul, roundTo, type Micro } from "./purchase/money";

// STOCK AGING, the arithmetic. Stock is aged by the date it was received. Receipts join the back of a first-in-first-out queue and issues
// take from the front, so what is left on hand is the newest stock and its age runs from each remaining receipt's date to the report date.
// (This is a physical view of age: it does not depend on the product's costing method.)
export type AgeMove = { d: string; qty: Micro };
export type Layer = { d: string; qty: Micro };

/** What is still on hand after `moves` (oldest first), as receipt layers, plus any quantity issued beyond what the queue held (negative stock). */
export function remainingLayers(moves: AgeMove[]): { layers: Layer[]; shortfall: Micro } {
  const layers: Layer[] = [];
  let shortfall = ZERO;
  for (const m of moves) {
    if (m.qty > ZERO) {
      let qty = m.qty;
      // a receipt first makes good any earlier over-issue, it is not new stock
      if (shortfall > ZERO) { const cover = shortfall < qty ? shortfall : qty; shortfall -= cover; qty -= cover; }
      if (qty > ZERO) layers.push({ d: m.d, qty });
    } else if (m.qty < ZERO) {
      let need = -m.qty;
      while (need > ZERO && layers.length) {
        const head = layers[0];
        if (head.qty > need) { head.qty -= need; need = ZERO; } else { need -= head.qty; layers.shift(); }
      }
      shortfall += need;
    }
  }
  return { layers, shortfall };
}

export const DEFAULT_EDGES = [30, 60, 90, 180];

/** "30,60,90,180" -> [30, 60, 90, 180]: whole days, rising, at most 8 slabs. Throws a readable Error otherwise. */
export function parseEdges(text: string | undefined): number[] {
  const parts = (text ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return DEFAULT_EDGES;
  const edges = parts.map(Number);
  if (parts.length > 8) throw new Error("Use at most 8 age slabs.");
  if (edges.some((e) => !Number.isInteger(e) || e < 1 || e > 3650)) throw new Error("Age slabs are whole numbers of days between 1 and 3650, like 30,60,90,180.");
  if (edges.some((e, i) => i > 0 && e <= edges[i - 1])) throw new Error("Age slabs must rise: each one larger than the one before.");
  return edges;
}

/** 30,60,90 -> ["0–30", "31–60", "61–90", "Over 90"] */
export const bucketLabels = (edges: number[]) => [...edges.map((e, i) => `${i === 0 ? 0 : edges[i - 1] + 1}–${e}`), `Over ${edges[edges.length - 1]}`];

/** Which slab an age in days falls in; the last slab is open-ended. */
export function bucketIndex(ageDays: number, edges: number[]): number {
  const i = edges.findIndex((e) => ageDays <= e);
  return i === -1 ? edges.length : i;
}

/** Whole days from one YYYY-MM-DD date to a later one (never negative). */
export const daysBetween = (from: string, to: string) => Math.max(0, Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000));

/** Spreads a product's stock value over its age slabs in proportion to quantity; the last slab with stock takes the rounding, so the slabs add up to `value` exactly. */
export function splitValue(value: Micro, quantities: Micro[]): Micro[] {
  const total = quantities.reduce((a, q) => a + q, ZERO);
  const out = quantities.map(() => ZERO);
  if (total <= ZERO) return out;
  const last = quantities.map((q) => q > ZERO).lastIndexOf(true);
  const whole = roundTo(value, 2);
  let given = ZERO;
  quantities.forEach((q, i) => {
    if (q <= ZERO) return;
    out[i] = i === last ? whole - given : roundTo(mul(div(q, total), value), 2);
    given += out[i];
  });
  return out;
}
