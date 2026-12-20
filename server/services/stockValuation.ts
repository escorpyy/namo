import { sql } from "drizzle-orm";
import { db } from "../db";
import { div, fmt, mul, roundTo, ZERO, toMicro, type Micro } from "./purchase/money";
import { valueAfterEach } from "./stockCostReplay";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// STOCK VALUATION (closing stock value = balance qty x costing rate), per product by the product's own valuation method:
//   WEIGHTED_AVERAGE : rate = all purchases and opening stock (qty x cost) / their qty, up to the date.      value = balance x rate
//   FIFO             : issues (sales, purchase returns; less sales returns) use the oldest receipts first; value = what is left of the newer receipts.
//   STANDARD_COST    : rate = the product's standard (purchase) rate from the stock master.                  value = balance x rate
// (the rules themselves live in stockCostReplay.ts, which the Stock Ledger Report also uses, so the two always agree)
// Receipt cost comes from the purchase side (landed rate, so cost assessments count), the opening stock rate (see namo.purchase_line_cost) or, for goods made
// in-house, the unit cost on a Finished Goods Receipt (a stock entry line that carries a unitCost). Other stock entries (transfers, adjustments, issues,
// returns) are not receipts at cost: they move quantity and are valued at the product's costing rate.
// This is the periodic method: sales do not carry a cost, the value is worked out for a date, and
//   COGS = opening stock + purchases + direct costs - closing stock.

const PURCHASE_SIDE = new Set(["OPENING_STOCK", "PURCHASE_CHALLAN", "PURCHASE_BILL"]);
/** `st`: the source document type; `side`: on the purchase side (see above); `cost`: the receipt's unit cost, when the movement is one and `withCost` was asked. */
export type Mov = { productId: number; locationId: number | null; batchNo: string | null; id: number; sid: number; d: string; qty: Micro; side: boolean; cost: Micro | null; st: string };

/** Every movement up to `asOf` (all of them when it is left out), by product, date, id. Cost lookups are skipped when `withCost` is false. */
export async function loadMovements(tx: Tx | typeof db, q: { companyId: number; branchId?: number; asOf?: string; openingAsOf?: string; productId?: number; withCost?: boolean }): Promise<Mov[]> {
  const asOf = q.asOf ?? "9999-12-31";
  const withCost = q.withCost !== false;
  const rows = (await tx.execute(sql`
    SELECT m."productId", m."locationId", m."batchNo", m.id, m."sourceId" AS sid, m."movementDate"::text AS d, m.qty::text AS qty, m."sourceType" AS st,
           ${withCost ? sql`(m."sourceType" = 'STOCK_ENTRY' AND EXISTS (SELECT 1 FROM "StockEntryLine" l WHERE l.id = m."sourceLineId" AND l."unitCost" IS NOT NULL))` : sql`false`} AS fg,
           ${withCost ? sql`CASE m."sourceType"
             WHEN 'OPENING_STOCK' THEN (SELECT o.rate::text FROM "StockOpeningBalance" o WHERE o.id = m."sourceLineId")
             WHEN 'PURCHASE_BILL' THEN "namo"."purchase_line_cost"(m."sourceLineId")::text
             WHEN 'PURCHASE_CHALLAN' THEN "namo"."purchase_challan_line_cost"(m."sourceLineId")::text
             WHEN 'STOCK_ENTRY' THEN (SELECT l."unitCost"::text FROM "StockEntryLine" l WHERE l.id = m."sourceLineId" AND l."unitCost" IS NOT NULL)
           END` : sql`NULL::text`} AS cost
      FROM "StockMovement" m
     WHERE m."companyId" = ${q.companyId} AND m."movementDate" <= ${asOf}::date
       ${q.branchId ? sql`AND m."branchId" = ${q.branchId}` : sql``} ${q.productId ? sql`AND m."productId" = ${q.productId}` : sql``}
     ORDER BY m."productId", m."movementDate", m.id`)) as any[];
  const movements: Mov[] = rows.map((r) => ({
    productId: Number(r.productId), locationId: r.locationId == null ? null : Number(r.locationId), batchNo: r.batchNo, id: Number(r.id), sid: Number(r.sid), d: r.d, qty: toMicro(r.qty),
    side: PURCHASE_SIDE.has(r.st) || r.fg === true, cost: r.cost == null ? null : toMicro(r.cost), st: r.st,
  }));
  // The stock-opening save route normally mirrors each opening row into StockMovement. Older or partially repaired data can lack that
  // mirror, which made a product with only opening stock disappear from the Stock Ledger. Reconstruct only missing rows for the fiscal year
  // containing the report's start date; never double-count a synchronized opening or combine snapshots from different fiscal years.
  if (q.openingAsOf) {
    const openings = (await tx.execute(sql`
      SELECT o.id, o."fiscalYearId" AS sid, sd."productId", o."locationId", o."batchNo", fy."startDate"::text AS d,
             o.quantity::text AS qty, ${withCost ? sql`o.rate::text` : sql`NULL::text`} AS cost
        FROM "StockOpeningBalance" o
        JOIN "StockDetail" sd ON sd.id = o."stockDetailId"
        JOIN "Product" p ON p.id = sd."productId"
        JOIN "FiscalYear" fy ON fy.id = o."fiscalYearId"
       WHERE p."companyId" = ${q.companyId} AND fy."startDate" <= ${q.openingAsOf}::date AND fy."endDate" >= ${q.openingAsOf}::date
         ${q.branchId ? sql`AND o."branchId" = ${q.branchId}` : sql``}
         ${q.productId ? sql`AND sd."productId" = ${q.productId}` : sql``}
         AND NOT EXISTS (
           SELECT 1 FROM "StockMovement" m WHERE m."branchId" = o."branchId" AND m."sourceType" = 'OPENING_STOCK'
             AND m."sourceId" = o."fiscalYearId" AND m."sourceLineId" = o.id
         )
       ORDER BY sd."productId", o.id
    `)) as any[];
    for (const r of openings) movements.push({
      productId: Number(r.productId), locationId: r.locationId == null ? null : Number(r.locationId), batchNo: r.batchNo,
      // Negative ids put a reconstructed opening ahead of same-day activity, as the opening should be the first stock entry of the year.
      id: -Number(r.id), sid: Number(r.sid), d: r.d, qty: toMicro(r.qty), side: true,
      cost: r.cost == null ? null : toMicro(r.cost), st: "OPENING_STOCK",
    });
  }
  movements.sort((a, b) => a.productId - b.productId || a.d.localeCompare(b.d) || a.id - b.id);
  return movements;
}

/** The valuation method and standard rate of every stock product of a company. */
export async function loadCostInfo(tx: Tx | typeof db, companyId: number) {
  return new Map(((await tx.execute(sql`
    SELECT p.id, p.code, p.description, u.code AS unit, sd."valuationMethod" AS method, sd."purchaseRate"::text AS std
      FROM "Product" p JOIN "StockDetail" sd ON sd."productId" = p.id JOIN "ProductUnit" u ON u.id = sd."baseUnitId" WHERE p."companyId" = ${companyId}`)) as any[]).map((r) => [Number(r.id), r]));
}

export type ValuationRow = {
  productId: number; code: string; description: string; unit: string; method: "FIFO" | "WEIGHTED_AVERAGE" | "STANDARD_COST";
  qty: string; rate: string; value: string; missingCost: boolean; negative: boolean;
  buckets: { locationId: number | null; locationName: string | null; batchNo: string | null; qty: string; value: string }[];
};

export async function stockValuation(tx: Tx | typeof db, q: { companyId: number; branchId?: number; asOf?: string; productId?: number }) {
  const movs = await loadMovements(tx, { ...q, openingAsOf: q.asOf });
  const info = await loadCostInfo(tx, q.companyId);
  const locs = new Map(((await tx.execute(sql`SELECT id, name FROM "Location" WHERE "companyId" = ${q.companyId}`)) as any[]).map((r) => [Number(r.id), String(r.name)]));

  const byProduct = new Map<number, Mov[]>();
  for (const m of movs) (byProduct.get(m.productId) ?? byProduct.set(m.productId, []).get(m.productId)!).push(m);

  const rows: ValuationRow[] = [];
  let total = ZERO;
  for (const [productId, list] of byProduct) {
    const p = info.get(productId);
    if (!p) continue;
    const balance = list.reduce((a, m) => a + m.qty, ZERO);
    if (balance === ZERO) continue;
    // also when nothing was ever bought or opened (e.g. only goods returned from before this system): there is no cost to value them at
    const missingCost = list.some((m) => m.side && m.qty > ZERO && m.cost === null) || !list.some((m) => m.side && m.qty > ZERO);
    const method = p.method as ValuationRow["method"];
    const value = valueAfterEach(list, method, toMicro(p.std ?? 0))[list.length - 1];
    const rate = balance > ZERO && value > ZERO ? div(value, balance) : ZERO;
    const bk = new Map<string, { locationId: number | null; batchNo: string | null; qty: Micro }>();
    for (const m of list) { const k = `${m.locationId ?? 0}|${m.batchNo ?? ""}`; const b = bk.get(k) ?? bk.set(k, { locationId: m.locationId, batchNo: m.batchNo, qty: ZERO }).get(k)!; b.qty += m.qty; }
    rows.push({
      productId, code: p.code, description: p.description, unit: p.unit, method, qty: fmt(balance), rate: fmt(rate, 6), value: fmt(value, 2), missingCost, negative: balance < ZERO,
      buckets: [...bk.values()].filter((b) => b.qty !== ZERO).map((b) => ({ locationId: b.locationId, locationName: b.locationId ? locs.get(b.locationId) ?? null : null, batchNo: b.batchNo, qty: fmt(b.qty), value: fmt(b.qty > ZERO ? roundTo(mul(b.qty, rate), 2) : ZERO, 2) })),
    });
    total += value;
  }
  rows.sort((a, b) => a.code.localeCompare(b.code));
  return { asOf: q.asOf ?? null, rows, totalValue: fmt(total, 2) };
}
