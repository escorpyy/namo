// Stock reports over several branches: each branch is worked out on its own (same costing as the single-branch report), then combined.
import { div, fmt, toMicro, ZERO } from "./purchase/money";
import type { StockAgingResult } from "./stockAging";
import type { StockLedgerResult, StockLedgerRow } from "./stockLedgerReport";
import type { stockValuation } from "./stockValuation";

type Valuation = Awaited<ReturnType<typeof stockValuation>>;
const add = (a: string | undefined | null, b: string | undefined | null, dp?: number) => fmt(toMicro(a ?? 0) + toMicro(b ?? 0), dp);
const rateOf = (value: string, qty: string) => (toMicro(qty) > ZERO && toMicro(value) > ZERO ? fmt(div(toMicro(value), toMicro(qty)), 6) : fmt(ZERO, 6));

export function combineValuation(parts: Valuation[]): Valuation {
  const byProduct = new Map<number, Valuation["rows"][number]>();
  for (const row of parts.flatMap((p) => p.rows)) {
    const sum = byProduct.get(row.productId);
    if (!sum) { byProduct.set(row.productId, { ...row, buckets: row.buckets.map((b) => ({ ...b })) }); continue; }
    sum.qty = add(sum.qty, row.qty); sum.value = add(sum.value, row.value, 2); sum.rate = rateOf(sum.value, sum.qty);
    sum.missingCost ||= row.missingCost; sum.negative ||= row.negative;
    for (const b of row.buckets) {
      const same = sum.buckets.find((x) => x.locationId === b.locationId && x.batchNo === b.batchNo);
      if (same) { same.qty = add(same.qty, b.qty); same.value = add(same.value, b.value, 2); } else sum.buckets.push({ ...b });
    }
  }
  return {
    asOf: parts[0]?.asOf ?? null, rows: [...byProduct.values()].sort((a, b) => a.code.localeCompare(b.code)),
    totalValue: parts.reduce((t, p) => add(t, p.totalValue, 2), "0"),
  };
}

export function combineAging(parts: StockAgingResult[]): StockAgingResult {
  const byProduct = new Map<number, StockAgingResult["rows"][number]>();
  for (const row of parts.flatMap((p) => p.rows)) {
    const sum = byProduct.get(row.productId);
    if (!sum) { byProduct.set(row.productId, { ...row }); continue; }
    sum.qty = add(sum.qty, row.qty); sum.value = add(sum.value, row.value, 2);
    sum.bucketQty = sum.bucketQty.map((x, i) => add(x, row.bucketQty[i]));
    sum.bucketValue = sum.bucketValue.map((x, i) => add(x, row.bucketValue[i], 2));
    if ((row.oldestDays ?? -1) > (sum.oldestDays ?? -1)) { sum.oldestDays = row.oldestDays; sum.oldestDate = row.oldestDate; }
    sum.negative ||= row.negative; sum.missingCost ||= row.missingCost;
  }
  return {
    ...parts[0], rows: [...byProduct.values()].sort((a, b) => a.code.localeCompare(b.code)),
    totalValue: parts.reduce((t, p) => add(t, p.totalValue, 2), "0"),
    totalBucketValue: parts[0].totalBucketValue.map((_, i) => parts.reduce((t, p) => add(t, p.totalBucketValue[i], 2), "0")),
  };
}

/** Openings merge per product, location and batch; movements go in date order with the running balances rebuilt across branches. */
export function combineLedger(parts: StockLedgerResult[]): StockLedgerResult {
  const { from, to, valued } = parts[0];
  const all = parts.flatMap((p, branch) => p.rows.map((row) => ({ branch, row })));
  const place = (r: StockLedgerRow) => `${r.productId}|${r.locationId ?? 0}|${r.batchNo ?? ""}`;
  const openings = new Map<string, StockLedgerRow>();
  const now = new Map<string, { qty: string; value: string }>(); // per branch and place, as of the row being written
  const total = new Map<number, { qty: string; value: string }>(), at = new Map<string, { qty: string; value: string }>();
  const move = (map: Map<any, { qty: string; value: string }>, key: any, qty: string, value: string) => {
    const old = map.get(key) ?? { qty: "0", value: "0" };
    const next = { qty: add(old.qty, qty), value: add(old.value, value, 2) };
    map.set(key, next);
    return next;
  };
  for (const { row } of all.filter((x) => x.row.kind === "OPENING")) {
    const sum = openings.get(place(row));
    if (!sum) openings.set(place(row), { ...row });
    else {
      sum.openQty = add(sum.openQty, row.openQty);
      if (valued) { sum.openValue = add(sum.openValue, row.openValue, 2); sum.value = add(sum.value, row.value, 2); }
    }
    move(total, row.productId, row.openQty, row.openValue ?? "0"); move(at, place(row), row.openQty, "0");
  }
  const moves = all.filter((x) => x.row.kind === "MOVEMENT").sort((a, b) => a.row.date.localeCompare(b.row.date));
  const rows = moves.map(({ branch, row }) => {
    // A branch's own balance value is cumulative, so the combined one moves by each row's value change.
    const sum = move(total, row.productId, row.qty, row.value ?? "0"), bucket = move(at, place(row), row.qty, "0");
    move(now, `${branch}|${place(row)}`, row.qty, row.value ?? "0");
    return {
      ...row, balanceQty: sum.qty, bucketQty: bucket.qty,
      ...(valued ? { balanceValue: sum.value, balanceRate: toMicro(sum.qty) > ZERO && toMicro(sum.value) > ZERO ? rateOf(sum.value, sum.qty) : null } : {}),
    };
  });
  const code = new Map(all.map((x) => [x.row.productId, x.row.code]));
  return {
    from, to, valued,
    rows: [...openings.values(), ...rows].sort((a, b) => code.get(a.productId)!.localeCompare(code.get(b.productId)!)),
  };
}
