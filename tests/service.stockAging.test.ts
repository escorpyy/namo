import { beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { DB_READY, uniq } from "./helpers";

// Stock Aging against a real database: the slabs hold the stock that is really left (oldest issued first), a transfer between locations does not
// make stock newer, and quantity and value add up to Stock Valuation for the same date.
describe.skipIf(!DB_READY)("Stock Aging (database)", () => {
  let db: any;
  let aging: typeof import("../server/services/stockAging");
  let valuation: typeof import("../server/services/stockValuation");
  let ledger: typeof import("../server/services/stockLedger");
  class Rollback extends Error {}
  const NOW = sql`now()`;
  beforeAll(async () => {
    ({ db } = await import("../server/db"));
    aging = await import("../server/services/stockAging");
    valuation = await import("../server/services/stockValuation");
    ledger = await import("../server/services/stockLedger");
  });
  const ins = async (tx: any, table: string, vals: Record<string, unknown>) => {
    const keys = Object.keys(vals);
    return (await tx.execute(sql`insert into ${sql.identifier(table)} (${sql.join(keys.map((k) => sql.identifier(k)), sql`, `)}) values (${sql.join(keys.map((k) => sql`${vals[k]}`), sql`, `)}) returning id`))[0].id as number;
  };

  async function world(tx: any) {
    const tag = uniq();
    const c = (s: string) => `${s}${tag}`.slice(0, 10);
    const companyId = await ins(tx, "Company", { code: c("CO"), name: `Aging ${tag}`, updatedAt: NOW });
    const branchId = await ins(tx, "Branch", { companyId, code: c("BR"), name: `Branch ${tag}`, updatedAt: NOW });
    const fiscalYearId = await ins(tx, "FiscalYear", { companyId, code: "2082/83", startDate: "2025-07-17", endDate: "2026-07-16", isCurrent: true, updatedAt: NOW });
    const unitId = await ins(tx, "ProductUnit", { companyId, code: c("PCS"), name: "Pcs", updatedAt: NOW });
    const pg = await ins(tx, "ProductGroup", { companyId, code: c("PG"), name: "Grains", updatedAt: NOW });
    const psg = await ins(tx, "ProductSubGroup", { code: c("PSG"), name: "Rice", productGroupId: pg, updatedAt: NOW });
    const store = await ins(tx, "Location", { companyId, code: c("STORE"), name: "Store", updatedAt: NOW });
    const shop = await ins(tx, "Location", { companyId, code: c("SHOP"), name: "Shop", updatedAt: NOW });
    const productId = await ins(tx, "Product", { companyId, code: c("RICE"), description: "Rice", type: "STOCK", productSubGroupId: psg, updatedAt: NOW });
    const stockDetailId = await ins(tx, "StockDetail", { productId, baseUnitId: unitId, valuationMethod: "WEIGHTED_AVERAGE", purchaseRate: 100, updatedAt: NOW });
    await ins(tx, "StockOpeningBalance", { branchId, fiscalYearId, stockDetailId, locationId: store, quantity: 10, rate: 100, value: 1000, updatedAt: NOW });
    await ledger.syncOpeningMovements(tx, { companyId, branchId, fiscalYearId });
    let line = 1;
    const move = (d: string, qty: number, locationId: number, sourceType: string, sourceId = 1) => ins(tx, "StockMovement", {
      companyId, branchId, productId, locationId, batchNo: null, movementDate: d, qty, sourceType, sourceId, sourceLineId: line++,
    });
    await move("2025-08-10", -4, store, "SALES_INVOICE");  // takes 4 of the 10 opened on 2025-07-17
    await move("2025-10-01", 5, store, "STOCK_ENTRY", 900); // 5 more received on 2025-10-01
    const entryId = await ins(tx, "StockEntry", { companyId, branchId, entryType: "TRANSFER", entryNumber: c("T"), entryDate: "2025-11-01", fiscalYear: "2082/83", locationId: store, toLocationId: shop, updatedAt: NOW });
    await move("2025-11-01", -3, store, "STOCK_ENTRY", entryId); // 3 moved from the store to the shop: same stock, not newer stock
    await move("2025-11-01", 3, shop, "STOCK_ENTRY", entryId);
    return { companyId, branchId, productId };
  }
  const run = async (body: (tx: any, w: Awaited<ReturnType<typeof world>>) => Promise<void>) => {
    try { await db.transaction(async (tx: any) => { await body(tx, await world(tx)); throw new Rollback(); }); } catch (e) { if (!(e instanceof Rollback)) throw e; }
  };
  const edges = [30, 60, 90, 180];

  it("ages what is left, oldest sold first, and a location transfer does not reset the age", async () => {
    await run(async (tx, w) => {
      const r = await aging.stockAging(tx, { companyId: w.companyId, branchId: w.branchId, asOf: "2025-12-01", edges });
      expect(r.buckets).toEqual(["0–30", "31–60", "61–90", "91–180", "Over 180"]);
      const row = r.rows.find((x) => x.productId === w.productId)!;
      // 10 opened (2025-07-17, 137 days) - 4 sold = 6 left in 91-180; 5 received 2025-10-01 (61 days) in 61-90; the transfer changes nothing
      expect(row.bucketQty.map(Number)).toEqual([0, 0, 5, 6, 0]);
      expect(row).toMatchObject({ group: "GRAINS", subGroup: "RICE", oldestDate: "2025-07-17", oldestDays: 137, negative: false });
    });
  });

  it("quantity and value add up to Stock Valuation for the same date", async () => {
    await run(async (tx, w) => {
      for (const asOf of ["2025-08-31", "2025-12-01", "2026-03-01"]) {
        const ref = await valuation.stockValuation(tx, { companyId: w.companyId, branchId: w.branchId, asOf });
        const r = await aging.stockAging(tx, { companyId: w.companyId, branchId: w.branchId, asOf, edges });
        const row = r.rows.find((x) => x.productId === w.productId)!, want = ref.rows.find((x) => x.productId === w.productId)!;
        expect(row.bucketQty.reduce((a, x) => a + Number(x), 0), asOf).toBeCloseTo(Number(want.qty), 6);
        expect(row.bucketValue.reduce((a, x) => a + Number(x), 0), asOf).toBeCloseTo(Number(want.value), 2);
        expect(r.totalValue).toBe(ref.totalValue);
        expect(r.totalBucketValue.reduce((a, x) => a + Number(x), 0)).toBeCloseTo(Number(ref.totalValue), 2);
      }
    });
  });

  it("a later date makes the same stock older and moves it to a later slab", async () => {
    await run(async (tx, w) => {
      const r = await aging.stockAging(tx, { companyId: w.companyId, branchId: w.branchId, asOf: "2026-03-01", edges });
      // 2025-07-17 is 227 days before 2026-03-01 (Over 180); 2025-10-01 is 151 days (91-180)
      expect(r.rows.find((x) => x.productId === w.productId)!.bucketQty.map(Number)).toEqual([0, 0, 0, 5, 6]);
    });
  });
});
