import { beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { DB_READY, uniq } from "./helpers";

// The Stock Ledger Report against a real database: for each valuation method, the report's closing quantity and value of every product equal
// Stock Valuation for the same date, opening + movements = closing in quantity and in value, and the quantity-only report carries the same quantities.
describe.skipIf(!DB_READY)("Stock Ledger Report (database): agrees with Stock Valuation", () => {
  let db: any;
  let report: typeof import("../server/services/stockLedgerReport");
  let valuation: typeof import("../server/services/stockValuation");
  let ledger: typeof import("../server/services/stockLedger");
  class Rollback extends Error {}
  const NOW = sql`now()`;

  beforeAll(async () => {
    ({ db } = await import("../server/db"));
    report = await import("../server/services/stockLedgerReport");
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
    const companyId = await ins(tx, "Company", { code: c("CO"), name: `Ledger report ${tag}`, updatedAt: NOW });
    const branchId = await ins(tx, "Branch", { companyId, code: c("BR"), name: `Branch ${tag}`, updatedAt: NOW });
    const fiscalYearId = await ins(tx, "FiscalYear", { companyId, code: "2082/83", startDate: "2025-07-17", endDate: "2026-07-16", isCurrent: true, updatedAt: NOW });
    const unitId = await ins(tx, "ProductUnit", { companyId, code: c("PCS"), name: "Pcs", updatedAt: NOW });
    const pg = await ins(tx, "ProductGroup", { companyId, code: c("PG"), name: "PG", updatedAt: NOW });
    const psg = await ins(tx, "ProductSubGroup", { code: c("PSG"), name: "PSG", productGroupId: pg, updatedAt: NOW });
    const store = await ins(tx, "Location", { companyId, code: c("STORE"), name: "Store", updatedAt: NOW });
    const shop = await ins(tx, "Location", { companyId, code: c("SHOP"), name: "Shop", updatedAt: NOW });
    const product = async (code: string, method: string) => {
      const id = await ins(tx, "Product", { companyId, code: c(code), description: code, type: "STOCK", productSubGroupId: psg, updatedAt: NOW });
      const stockDetailId = await ins(tx, "StockDetail", { productId: id, baseUnitId: unitId, valuationMethod: method, purchaseRate: 150, updatedAt: NOW });
      // 10 in the store at 100 and 10 in the shop at 200, both brought forward on the first day of the year
      await ins(tx, "StockOpeningBalance", { branchId, fiscalYearId, stockDetailId, locationId: store, quantity: 10, rate: 100, value: 1000, updatedAt: NOW });
      await ins(tx, "StockOpeningBalance", { branchId, fiscalYearId, stockDetailId, locationId: shop, quantity: 10, rate: 200, value: 2000, updatedAt: NOW });
      return id;
    };
    const products = { FIFO: await product("FIFO", "FIFO"), WA: await product("WA", "WEIGHTED_AVERAGE"), STD: await product("STD", "STANDARD_COST") };
    await ledger.syncOpeningMovements(tx, { companyId, branchId, fiscalYearId });
    let line = 1;
    const move = (productId: number, d: string, qty: number, location: number, type: string) => ins(tx, "StockMovement", {
      companyId, branchId, productId, locationId: location, batchNo: null, movementDate: d, qty, sourceType: type, sourceId: 1, sourceLineId: line++,
    });
    for (const id of Object.values(products)) {
      await move(id, "2025-07-25", -8, store, "SALES_INVOICE");
      await move(id, "2025-08-10", -5, shop, "SALES_INVOICE");
      await move(id, "2025-08-15", 3, store, "STOCK_ENTRY"); // goods back: not a receipt
      await move(id, "2025-09-01", -4, store, "SALES_INVOICE");
      await move(id, "2025-09-01", -2, shop, "SALES_INVOICE"); // same day as the one above: order is by id
    }
    return { companyId, branchId, fiscalYearId, unitId, psg, products, openingOnlyCode: c("ONLY") };
  }

  const run = async (body: (tx: any, w: Awaited<ReturnType<typeof world>>) => Promise<void>) => {
    try { await db.transaction(async (tx: any) => { await body(tx, await world(tx)); throw new Rollback(); }); } catch (e) { if (!(e instanceof Rollback)) throw e; }
  };

  it("the closing quantity and value of every product equal Stock Valuation, from any starting day, and everything adds up", async () => {
    await run(async (tx, w) => {
      for (const to of ["2025-07-31", "2025-08-31", "2025-12-31"]) {
        const ref = await valuation.stockValuation(tx, { companyId: w.companyId, branchId: w.branchId, asOf: to });
        for (const from of ["2025-07-17", "2025-07-26", "2025-08-12", "2025-09-01", "2025-11-01"]) {
          if (from > to) continue;
          const v = await report.stockLedgerReport(tx, { companyId: w.companyId, branchId: w.branchId, from, to, valued: true });
          const q = await report.stockLedgerReport(tx, { companyId: w.companyId, branchId: w.branchId, from, to, valued: false });
          for (const [name, productId] of Object.entries(w.products)) {
            const rows = v.rows.filter((r) => r.productId === productId);
            const moves = rows.filter((r) => r.kind === "MOVEMENT");
            const open = rows.filter((r) => r.kind === "OPENING");
            const openQty = open.reduce((a, r) => a + Number(r.openQty), 0), openValue = open.reduce((a, r) => a + Number(r.openValue), 0);
            const closeQty = moves.length ? Number(moves.at(-1)!.balanceQty) : openQty, closeValue = moves.length ? Number(moves.at(-1)!.balanceValue) : openValue;
            const want = ref.rows.find((r) => r.productId === productId);
            const label = `${name} ${from}..${to}`;
            expect(closeQty, label).toBeCloseTo(Number(want?.qty ?? 0), 6);
            expect(closeValue, label).toBeCloseTo(Number(want?.value ?? 0), 2);
            expect(openQty + moves.reduce((a, r) => a + Number(r.qty), 0), `${label} quantity adds up`).toBeCloseTo(closeQty, 6);
            expect(openValue + moves.reduce((a, r) => a + Number(r.value), 0), `${label} value adds up`).toBeCloseTo(closeValue, 2);
            // the location + batch balances add up to the product's
            const lastIn = new Map<string, number>();
            for (const r of moves) lastIn.set(`${r.locationId}`, Number(r.bucketQty));
            for (const r of open) if (!lastIn.has(`${r.locationId}`)) lastIn.set(`${r.locationId}`, Number(r.openQty));
            expect([...lastIn.values()].reduce((a, b) => a + b, 0), `${label} locations add up`).toBeCloseTo(closeQty, 6);
            // quantity only: the same lines and quantities, no values
            const qrows = q.rows.filter((r) => r.productId === productId);
            expect(qrows.map((r) => r.balanceQty), label).toEqual(rows.map((r) => r.balanceQty));
            expect(qrows.every((r) => r.value === undefined && r.balanceValue === undefined), label).toBe(true);
          }
        }
      }
    });
  });

  it("opening stock dated on the period start is an opening balance, not an In line; a later start carries it forward per location", async () => {
    await run(async (tx, w) => {
      const first = await report.stockLedgerReport(tx, { companyId: w.companyId, branchId: w.branchId, from: "2025-07-17", to: "2025-12-31", valued: false });
      const fifo = first.rows.filter((r) => r.productId === w.products.FIFO);
      // opening stock dated on the period's first day is the brought-forward balance, not In quantity (see replayProduct)
      expect(fifo.filter((r) => r.kind === "OPENING").map((r) => `${r.location}:${Number(r.openQty)}`).sort()).toEqual(["SHOP:10", "STORE:10"]);
      expect(fifo.filter((r) => r.docLabel === "Opening stock")).toHaveLength(0);
      const later = await report.stockLedgerReport(tx, { companyId: w.companyId, branchId: w.branchId, from: "2025-08-01", to: "2025-12-31", valued: false });
      const opening = later.rows.filter((r) => r.productId === w.products.FIFO && r.kind === "OPENING");
      expect(opening.map((r) => `${r.location}:${Number(r.openQty)}`).sort()).toEqual(["SHOP:10", "STORE:2"]);
      expect(later.rows.filter((r) => r.productId === w.products.FIFO && r.kind === "MOVEMENT").map((r) => r.date)).toEqual(["2025-08-10", "2025-08-15", "2025-09-01", "2025-09-01"]);
    });
  });

  it("reports opening-only stock when its StockMovement mirror is missing", async () => {
    await run(async (tx, w) => {
      const productId = await ins(tx, "Product", { companyId: w.companyId, code: w.openingOnlyCode, description: "Opening only", type: "STOCK", productSubGroupId: w.psg, updatedAt: NOW });
      const detailId = await ins(tx, "StockDetail", { productId, baseUnitId: w.unitId, valuationMethod: "FIFO", purchaseRate: 25, updatedAt: NOW });
      await ins(tx, "StockOpeningBalance", { branchId: w.branchId, fiscalYearId: w.fiscalYearId, stockDetailId: detailId, quantity: 4, rate: 25, value: 100, updatedAt: NOW });

      const v = await report.stockLedgerReport(tx, { companyId: w.companyId, branchId: w.branchId, from: "2025-08-01", to: "2025-12-31", valued: true });
      const rows = v.rows.filter((r) => r.productId === productId);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ kind: "OPENING", docLabel: "Opening balance", openQty: "4.000000", openValue: "100.00" });
    });
  });

  it("refuses a From date after the To date", async () => {
    await run(async (tx, w) => {
      await expect(report.stockLedgerReport(tx, { companyId: w.companyId, branchId: w.branchId, from: "2025-09-01", to: "2025-08-01", valued: false })).rejects.toThrow(/From date/);
    });
  });
});
