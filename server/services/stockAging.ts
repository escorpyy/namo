import { eq, sql } from "drizzle-orm";
import { db } from "../db";
import * as S from "../db/schema";
import { fmt, toMicro, ZERO, type Micro } from "./purchase/money";
import { loadMovements, stockValuation, type Mov } from "./stockValuation";
import { bucketIndex, bucketLabels, daysBetween, remainingLayers, splitValue } from "./stockAgingMath";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// STOCK AGING: the stock on hand on a date, by product, split into age slabs (days since receipt, oldest stock leaves first; see stockAgingMath.ts).
// The product list, quantity and value come from Stock Valuation, so the slabs add up to its closing figures. A slab's value is the product's
// value spread over its slabs in proportion to quantity (the periodic method keeps no cost on a movement, so a layer has no cost of its own).
// Transfers between locations of the branch move stock without making it newer, so they are left out of the ageing.
export type StockAgingRow = {
  productId: number; code: string; description: string; unit: string; group: string; subGroup: string; category: string | null;
  qty: string; value: string; oldestDate: string | null; oldestDays: number | null;
  bucketQty: string[]; bucketValue: string[]; negative: boolean; missingCost: boolean;
};
export type StockAgingResult = { asOf: string; buckets: string[]; rows: StockAgingRow[]; totalValue: string; totalBucketValue: string[] };

export async function stockAging(tx: Tx | typeof db, q: { companyId: number; branchId: number; asOf: string; edges: number[] }): Promise<StockAgingResult> {
  const valuation = await stockValuation(tx, { companyId: q.companyId, branchId: q.branchId, asOf: q.asOf });
  const movs = await loadMovements(tx, { companyId: q.companyId, branchId: q.branchId, asOf: q.asOf, openingAsOf: q.asOf, withCost: false });
  const transfers = new Set(((await tx.execute(sql`
    SELECT m.id FROM "StockMovement" m JOIN "StockEntry" e ON e.id = m."sourceId"
     WHERE m."sourceType" = 'STOCK_ENTRY' AND e."entryType" = 'TRANSFER' AND m."companyId" = ${q.companyId} AND m."branchId" = ${q.branchId} AND m."movementDate" <= ${q.asOf}::date`)) as any[]).map((r) => Number(r.id)));
  const byProduct = new Map<number, Mov[]>();
  for (const m of movs) if (!transfers.has(m.id)) (byProduct.get(m.productId) ?? byProduct.set(m.productId, []).get(m.productId)!).push(m);

  const P = S.product;
  const info = new Map((await tx.select({ id: P.id, group: S.productGroup.name, subGroup: S.productSubGroup.name, category: S.stockCategory.name })
    .from(P).innerJoin(S.stockDetail, eq(S.stockDetail.productId, P.id))
    .innerJoin(S.productSubGroup, eq(S.productSubGroup.id, P.productSubGroupId)).innerJoin(S.productGroup, eq(S.productGroup.id, S.productSubGroup.productGroupId))
    .leftJoin(S.stockCategory, eq(S.stockCategory.id, S.stockDetail.stockCategoryId)).where(eq(P.companyId, q.companyId))).map((r) => [r.id, r] as const));

  const slabs = q.edges.length + 1;
  const totals: Micro[] = Array.from({ length: slabs }, () => ZERO);
  let totalValue = ZERO;
  const rows: StockAgingRow[] = [];
  for (const v of valuation.rows) {
    const { layers, shortfall } = remainingLayers((byProduct.get(v.productId) ?? []).map((m) => ({ d: m.d, qty: m.qty })));
    const qty: Micro[] = Array.from({ length: slabs }, () => ZERO);
    for (const l of layers) qty[bucketIndex(daysBetween(l.d, q.asOf), q.edges)] += l.qty;
    const value = splitValue(toMicro(v.value), qty);
    value.forEach((x, i) => { totals[i] += x; });
    totalValue += toMicro(v.value);
    const g = info.get(v.productId);
    rows.push({
      productId: v.productId, code: v.code, description: v.description, unit: v.unit, group: g?.group ?? "", subGroup: g?.subGroup ?? "", category: g?.category ?? null,
      qty: v.qty, value: v.value, oldestDate: layers[0]?.d ?? null, oldestDays: layers[0] ? daysBetween(layers[0].d, q.asOf) : null,
      bucketQty: qty.map((x) => fmt(x)), bucketValue: value.map((x) => fmt(x, 2)), negative: v.negative || shortfall > ZERO, missingCost: v.missingCost,
    });
  }
  return { asOf: q.asOf, buckets: bucketLabels(q.edges), rows, totalValue: fmt(totalValue, 2), totalBucketValue: totals.map((x) => fmt(x, 2)) };
}
