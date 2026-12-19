import { allocateByWeights, div, type Micro, ZERO } from "./purchase-calculation";

// Product-wise NET costing of one purchase bill (pure). Net purchase cost = what the bill itself says the goods cost:
// basic amount, then the line terms, then the header terms spread over the lines. VAT terms and the Round Off term are left out,
// and so is everything outside this bill (linked service bills, import assessments), which is what landed cost adds.
//
//   rate after line terms   = (basic + signed line terms of that line) / qty
//   header term share       = the term's amount split over the lines, by quantity when the term says QUANTITY, otherwise by the
//                             line's value after line terms (the base a header ITEM_VALUE term is charged on)
//   net rate                = (basic + line terms + header term shares) / qty

export type NetCostLine = { id: number; lineNumber: number; qty: Micro; basicAmount: Micro };
export type NetCostTerm = {
  name: string;
  /** null = header term, otherwise the line number the term sits on */
  lineNumber: number | null;
  nature: "ADDITIVE" | "DEDUCTIVE";
  finalAmount: Micro;
  category: string;
  vatTreatment: string;
  allocationBasis: "QUANTITY" | "VALUE" | null;
};
export type NetCostRow = {
  id: number; lineNumber: number; qty: Micro; basicAmount: Micro;
  lineTerms: Micro; afterLineTerms: Micro; headerTerms: Micro; netAmount: Micro;
  basicRate: Micro; rateAfterLineTerms: Micro; netRate: Micro;
};
export type NetCostResult = {
  rows: NetCostRow[];
  totals: { basicAmount: Micro; lineTerms: Micro; afterLineTerms: Micro; headerTerms: Micro; netAmount: Micro };
  /** terms that were left out of the costing (VAT, Round Off), signed */
  excluded: { name: string; signed: Micro }[];
  /** header terms that could not be spread because every line has zero quantity and zero value */
  unallocated: Micro;
};

const signed = (t: NetCostTerm): Micro => (t.nature === "ADDITIVE" ? t.finalAmount : -t.finalAmount);
export const isExcludedFromNetCost = (t: Pick<NetCostTerm, "category" | "vatTreatment">) => t.category === "ROUNDED" || t.vatTreatment !== "NONE";
const rateOf = (amount: Micro, qty: Micro): Micro => (qty === ZERO ? ZERO : div(amount, qty));

export function netCosting(lines: NetCostLine[], terms: NetCostTerm[]): NetCostResult {
  const excluded: NetCostResult["excluded"] = [];
  const used: NetCostTerm[] = [];
  for (const t of terms) {
    if (isExcludedFromNetCost(t)) { if (t.finalAmount !== ZERO) excluded.push({ name: t.name, signed: signed(t) }); } else used.push(t);
  }

  const lineTerms = new Map<number, Micro>();
  for (const t of used) if (t.lineNumber !== null) lineTerms.set(t.lineNumber, (lineTerms.get(t.lineNumber) ?? ZERO) + signed(t));
  const afterLine = lines.map((l) => l.basicAmount + (lineTerms.get(l.lineNumber) ?? ZERO));

  const header = lines.map(() => ZERO);
  let unallocated = ZERO;
  for (const t of used) {
    if (t.lineNumber !== null || t.finalAmount === ZERO) continue;
    const bases = t.allocationBasis === "QUANTITY" ? [lines.map((l) => l.qty)] : [afterLine.map((v) => (v < ZERO ? ZERO : v)), lines.map((l) => l.qty)];
    let parts: Micro[] | null = null;
    for (const weights of bases) {
      if (weights.length === 0 || weights.reduce((a, b) => a + b, ZERO) === ZERO) continue;
      parts = allocateByWeights(t.finalAmount, weights);
      break;
    }
    if (!parts) { unallocated += signed(t); continue; }
    const sign = t.nature === "ADDITIVE" ? 1n : -1n;
    parts.forEach((p, i) => { header[i] += sign * p; });
  }

  const rows: NetCostRow[] = lines.map((l, i) => {
    const lt = lineTerms.get(l.lineNumber) ?? ZERO;
    const net = afterLine[i] + header[i];
    return {
      id: l.id, lineNumber: l.lineNumber, qty: l.qty, basicAmount: l.basicAmount,
      lineTerms: lt, afterLineTerms: afterLine[i], headerTerms: header[i], netAmount: net,
      basicRate: rateOf(l.basicAmount, l.qty), rateAfterLineTerms: rateOf(afterLine[i], l.qty), netRate: rateOf(net, l.qty),
    };
  });
  const add = (pick: (r: NetCostRow) => Micro) => rows.reduce((a, r) => a + pick(r), ZERO);
  return {
    rows, excluded, unallocated,
    totals: { basicAmount: add((r) => r.basicAmount), lineTerms: add((r) => r.lineTerms), afterLineTerms: add((r) => r.afterLineTerms), headerTerms: add((r) => r.headerTerms), netAmount: add((r) => r.netAmount) },
  };
}
