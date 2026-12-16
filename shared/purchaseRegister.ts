// Splits a bill's billing terms over its item lines, for the item-wise Purchase Register.
// A line term stays on its line. A header term uses its stored landed-cost split when that covers these lines; otherwise it is shared
// pro rata to (basic + line terms). Each term's shares add up to the term's amount exactly, so lines total to the bill total.
import { allocateByWeights, sum, ZERO, type Micro } from "./purchase-calculation";

export type RegisterLine = { id: number; basic: Micro };
export type RegisterTerm = { id: number; termId: number; lineId: number | null; nature: "ADDITIVE" | "DEDUCTIVE"; amount: Micro };
export type RegisterAllocation = { documentTermId: number; lineId: number; amount: Micro };

/** Per line id: signed amount by term id. */
export function splitTermsOverLines(lines: RegisterLine[], terms: RegisterTerm[], allocations: RegisterAllocation[]): Map<number, Map<number, Micro>> {
  const out = new Map<number, Map<number, Micro>>(lines.map((l) => [l.id, new Map<number, Micro>()]));
  if (!lines.length) return out;
  const sign = (t: RegisterTerm) => (t.nature === "DEDUCTIVE" ? -1n : 1n);
  const add = (lineId: number, termId: number, amount: Micro) => { const m = out.get(lineId)!; m.set(termId, (m.get(termId) ?? ZERO) + amount); };

  for (const t of terms) if (t.lineId !== null && out.has(t.lineId)) add(t.lineId, t.termId, sign(t) * t.amount);

  const weights = lines.map((l) => { const w = l.basic + sum([...out.get(l.id)!.values()]); return w > ZERO ? w : ZERO; });
  if (sum(weights) === ZERO) weights[0] = 1_000_000n;

  for (const t of terms) {
    if (t.lineId !== null) continue;
    const stored = allocations.filter((a) => a.documentTermId === t.id && out.has(a.lineId));
    if (stored.length && sum(stored.map((a) => a.amount)) === t.amount) {
      for (const a of stored) add(a.lineId, t.termId, sign(t) * a.amount);
    } else {
      allocateByWeights(t.amount, weights).forEach((part, i) => add(lines[i].id, t.termId, sign(t) * part));
    }
  }
  return out;
}
