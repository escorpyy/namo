import { div, mul, roundTo, ZERO, type Micro } from "./purchase/money";
import type { Mov } from "./stockValuation";

// ONE place for the stock costing rules, used by Stock Valuation (closing value) and by the Stock Ledger Report (value after every movement).
// Input: one product's movements in order (date, then id). Output: the value of the stock on hand AFTER each movement, by the product's method.
//   WEIGHTED_AVERAGE : rate = all purchase-side receipts (qty x cost) / their qty, up to that point.            value = balance x rate
//   FIFO             : issues (sales, purchase returns; less sales returns) use the oldest receipts first;       value = what is left of the newer receipts
//   STANDARD_COST    : rate = the product's standard (purchase) rate from the stock master.                     value = balance x rate
// A balance of zero or less is worth nothing (there is no cost to value a shortage at).

export type CostMethod = "FIFO" | "WEIGHTED_AVERAGE" | "STANDARD_COST";
/** `side`: the movement is on the purchase side (opening stock, purchase challan or bill, finished goods receipt): a receipt carries `cost`; the rest only move quantity. */
export type CostMovement = { qty: Micro; side: boolean; cost: Micro | null };

export function valueAfterEach(list: CostMovement[], method: CostMethod, standard: Micro): Micro[] {
  const out: Micro[] = new Array(list.length);
  let balance = ZERO;
  // weighted average: running totals of the purchase side
  let bought = ZERO, cost = ZERO;
  // FIFO: receipt layers (appended in order) with running totals, so what is left after `issued` is found without walking the layers
  const layerCost: Micro[] = [], cumQty: Micro[] = [], cumValue: Micro[] = [];
  let issued = ZERO; // what went out, less what came back (sales returns and reversed sales undo an issue; they are not new receipts)

  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    balance += m.qty;
    if (method === "WEIGHTED_AVERAGE") {
      if (m.side) { bought += m.qty; cost += mul(m.qty, m.cost ?? ZERO); }
      out[i] = balance > ZERO && bought > ZERO ? roundTo(mul(balance, div(cost, bought)), 2) : ZERO;
    } else if (method === "STANDARD_COST") {
      out[i] = balance > ZERO ? roundTo(mul(balance, standard), 2) : ZERO;
    } else {
      if (m.side && m.qty > ZERO) {
        const c = m.cost ?? ZERO;
        layerCost.push(c);
        cumQty.push((cumQty[cumQty.length - 1] ?? ZERO) + m.qty);
        cumValue.push((cumValue[cumValue.length - 1] ?? ZERO) + roundTo(mul(m.qty, c), 2));
      }
      if (m.qty < ZERO) issued -= m.qty; else if (!m.side) issued -= m.qty;
      if (balance <= ZERO || !cumQty.length) { out[i] = ZERO; continue; }
      const eaten = issued < ZERO ? ZERO : issued;
      // the first layer that is not eaten completely
      let lo = 0, hi = cumQty.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (cumQty[mid] > eaten) hi = mid; else lo = mid + 1; }
      if (lo === cumQty.length) { out[i] = ZERO; continue; }
      const left = cumQty[lo] - eaten;
      out[i] = roundTo(mul(left, layerCost[lo]), 2) + (cumValue[cumValue.length - 1] - cumValue[lo]);
    }
  }
  return out;
}

// ---------- the replay of one product, for the Stock Ledger Report (pure: no database) ----------
const bucketKey = (m: { locationId: number | null; batchNo: string | null }) => `${m.locationId ?? 0}|${m.batchNo ?? ""}`;
export type ReplayMovement = { mov: Mov; balance: Micro; bucket: Micro; after: Micro | null; delta: Micro | null };
export type Replay = {
  openQty: Micro; openValue: Micro;
  /** the opening quantity of each location + batch, with the opening value shared out over them */
  openBuckets: { locationId: number | null; batchNo: string | null; qty: Micro; value: Micro }[];
  moves: ReplayMovement[];
  closeQty: Micro; closeValue: Micro | null;
};

/** `list`: the product's movements up to the end of the period, in order. `from`: first day of the period (YYYY-MM-DD). */
export function replayProduct(list: Mov[], from: string, valued: { method: CostMethod; standard: Micro } | null): Replay {
  const series = valued ? valueAfterEach(list, valued.method, valued.standard) : null;
  // Opening stock is posted on the first day of the fiscal year. It belongs to the
  // brought-forward balance, not to the period's In columns. Other movements on
  // that same day are genuine period activity and must remain in the movement list.
  const split = list.findIndex((m) => m.d > from || (m.d === from && m.st !== "OPENING_STOCK"));
  const cut = split < 0 ? list.length : split;
  const buckets = new Map<string, { locationId: number | null; batchNo: string | null; qty: Micro }>();
  const bucket = (m: Mov) => buckets.get(bucketKey(m)) ?? buckets.set(bucketKey(m), { locationId: m.locationId, batchNo: m.batchNo, qty: ZERO }).get(bucketKey(m))!;

  let balance = ZERO;
  for (let i = 0; i < cut; i++) { balance += list[i].qty; bucket(list[i]).qty += list[i].qty; }
  const openQty = balance;
  const openValue = series && cut > 0 ? series[cut - 1] : ZERO;

  // share the opening value over the buckets by quantity; what rounding leaves over goes to the biggest one, so the buckets add up to the product
  const open = [...buckets.values()].filter((b) => b.qty !== ZERO).map((b) => ({ ...b, value: ZERO }));
  if (series && openQty > ZERO && openValue > ZERO) {
    const rate = div(openValue, openQty);
    let given = ZERO;
    for (const b of open) if (b.qty > ZERO) { b.value = roundTo(mul(b.qty, rate), 2); given += b.value; }
    const biggest = open.reduce((a, b) => (b.qty > a.qty ? b : a), open[0]);
    biggest.value += openValue - given;
  }

  const moves: ReplayMovement[] = [];
  for (let i = cut; i < list.length; i++) {
    const m = list[i];
    balance += m.qty;
    const b = bucket(m); b.qty += m.qty;
    const after = series ? series[i] : null;
    moves.push({ mov: m, balance, bucket: b.qty, after, delta: series ? series[i] - (i > 0 ? series[i - 1] : ZERO) : null });
  }
  return { openQty, openValue, openBuckets: open, moves, closeQty: balance, closeValue: series && list.length ? series[list.length - 1] : series ? ZERO : null };
}
