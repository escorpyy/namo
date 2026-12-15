import { beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { DB_READY, uniq } from "./helpers";

describe.skipIf(!DB_READY)("stock entries: transfer, adjustment, issue, consumption, issue return and finished goods", () => {
  let db: any;
  let svc: typeof import("../server/services/stockEntry");
  let ledger: typeof import("../server/services/stockLedger");
  let valuation: typeof import("../server/services/stockValuation");
  class Rollback extends Error {}
  const NOW = sql`now()`;
  const ACTOR = { userId: null };
  const DATE = "2025-10-14";

  beforeAll(async () => {
    ({ db } = await import("../server/db"));
    svc = await import("../server/services/stockEntry");
    ledger = await import("../server/services/stockLedger");
    valuation = await import("../server/services/stockValuation");
  });

  const ins = async (tx: any, table: string, vals: Record<string, unknown>) => {
    const keys = Object.keys(vals);
    const q = sql`insert into ${sql.identifier(table)} (${sql.join(keys.map((k) => sql.identifier(k)), sql`, `)}) values (${sql.join(keys.map((k) => sql`${vals[k]}`), sql`, `)}) returning id`;
    return (await tx.execute(q))[0].id as number;
  };

  async function world(tx: any) {
    const tag = uniq();
    const c = (s: string) => `${s}${tag}`.slice(0, 10);
    const companyId = await ins(tx, "Company", { code: c("CO"), name: `Stock entry test ${tag}`, updatedAt: NOW });
    const branchId = await ins(tx, "Branch", { companyId, code: c("BR"), name: `Branch ${tag}`, updatedAt: NOW });
    await ins(tx, "FiscalYear", { companyId, code: "2082/83", startDate: "2025-07-17", endDate: "2026-07-16", isCurrent: true, updatedAt: NOW });
    const unitId = await ins(tx, "ProductUnit", { companyId, code: c("PCS"), name: "Pcs", updatedAt: NOW });
    const pg = await ins(tx, "ProductGroup", { companyId, code: c("PG"), name: "PG", updatedAt: NOW });
    const psg = await ins(tx, "ProductSubGroup", { code: c("PSG"), name: "PSG", productGroupId: pg, updatedAt: NOW });
    const stock = async (code: string, extra: Record<string, unknown> = {}) => {
      const id = await ins(tx, "Product", { companyId, code: c(code), description: code, type: "STOCK", productSubGroupId: psg, updatedAt: NOW });
      await ins(tx, "StockDetail", { productId: id, baseUnitId: unitId, updatedAt: NOW, ...extra });
      return id;
    };
    const rice = await stock("RICE"), medicine = await stock("MED", { tracksBatch: true, tracksExpiry: true });
    const accountGroupId = await ins(tx, "AccountGroup", { companyId, code: c("GEXP"), description: "Expense", type: "EXPENSE", updatedAt: NOW });
    const accountSubGroupId = await ins(tx, "AccountSubGroup", { code: c("SEXP"), description: "Expense sub", accountGroupId, updatedAt: NOW });
    const glId = await ins(tx, "GeneralLedger", { companyId, code: c("PURCH"), name: "Purchases", accountGroupId, accountSubGroupId, normalBalance: "DEBIT", glType: "OTHER", updatedAt: NOW });
    const serviceId = await ins(tx, "Product", { companyId, code: c("SERV"), description: "Service", type: "NON_STOCK", productSubGroupId: psg, updatedAt: NOW });
    await ins(tx, "NonStockDetail", { productId: serviceId, unitId, salesGLId: glId, purchaseGLId: glId, updatedAt: NOW });
    const store = await ins(tx, "Location", { companyId, code: c("STORE"), name: "Store", updatedAt: NOW });
    const shop = await ins(tx, "Location", { companyId, code: c("SHOP"), name: "Shop", updatedAt: NOW });
    const idle = await ins(tx, "Location", { companyId, code: c("IDLE"), name: "Idle", isActive: false, updatedAt: NOW });
    // 100 rice in the store, 20 of batch B1 of the medicine in the store
    const open = (productId: number, qty: number, batchNo: string | null, expiry: string | null, line: number) => ins(tx, "StockMovement", {
      companyId, branchId, productId, locationId: store, batchNo, expiryDate: expiry, movementDate: "2025-07-17", qty, sourceType: "OPENING_STOCK", sourceId: 1, sourceLineId: line,
    });
    await open(rice, 100, null, null, 900001); // line ids no real opening balance has, so these carry no cost
    await open(medicine, 20, "B1", "2027-01-01", 900002);
    // another company's location, to prove it cannot be used
    const otherCo = await ins(tx, "Company", { code: c("OC"), name: `Other ${tag}`, updatedAt: NOW });
    const foreignLocation = await ins(tx, "Location", { companyId: otherCo, code: c("FOR"), name: "Foreign", updatedAt: NOW });
    const otherGl = await ins(tx, "GeneralLedger", { companyId: otherCo, code: c("OGL"), name: "Other ledger", accountGroupId: await ins(tx, "AccountGroup", { companyId: otherCo, code: c("OG"), description: "Expense", type: "EXPENSE", updatedAt: NOW }), normalBalance: "DEBIT", glType: "OTHER", updatedAt: NOW });
    return { companyId, branchId, unitId, rice, medicine, serviceId, store, shop, idle, foreignLocation, glId, otherGl };
  }
  type W = Awaited<ReturnType<typeof world>>;

  const run = async (body: (tx: any, w: W) => Promise<void>) => {
    try {
      await db.transaction(async (tx: any) => { await body(tx, await world(tx)); throw new Rollback(); });
    } catch (e) {
      if (!(e instanceof Rollback)) throw e;
    }
  };
  const on = (tx: any, w: W, productId: number, locationId: number | null, batchNo: string | null = null) =>
    ledger.stockBalance(tx, { companyId: w.companyId, branchId: w.branchId, productId, locationId: locationId ?? undefined }).then((r) =>
      Number(r.filter((x) => x.locationId === locationId && x.batchNo === batchNo).reduce((a, x) => a + Number(x.qty), 0)));
  const transfer = (w: W, over: Record<string, unknown> = {}, qty = 30) => ({
    companyId: w.companyId, branchId: w.branchId, entryType: "TRANSFER" as const, entryDate: DATE, fiscalYear: "2082/83", locationId: w.store, toLocationId: w.shop,
    lines: [{ productId: w.rice, qty, unitId: w.unitId }], ...over,
  });
  const adjustment = (w: W, over: Record<string, unknown> = {}, qty = 5) => ({
    companyId: w.companyId, branchId: w.branchId, entryType: "ADJUSTMENT" as const, entryDate: DATE, fiscalYear: "2082/83", locationId: w.store, direction: "DECREASE" as const, reason: "DAMAGED" as const,
    lines: [{ productId: w.rice, qty, unitId: w.unitId }], ...over,
  });
  const outgoing = (w: W, type: "ISSUE" | "CONSUMPTION", over: Record<string, unknown> = {}, qty = 10) => ({
    companyId: w.companyId, branchId: w.branchId, entryType: type, entryDate: DATE, fiscalYear: "2082/83", locationId: w.store,
    ...(type === "ISSUE" ? { issuedTo: "Kitchen" } : {}), lines: [{ productId: w.rice, qty, unitId: w.unitId }], ...over,
  });
  const giveBack = (w: W, issueId: number, over: Record<string, unknown> = {}, qty = 4) => ({
    companyId: w.companyId, branchId: w.branchId, entryType: "ISSUE_RETURN" as const, entryDate: DATE, fiscalYear: "2082/83", locationId: w.store, issueEntryId: issueId,
    lines: [{ productId: w.rice, qty, unitId: w.unitId }], ...over,
  });
  const made = (w: W, issueId: number | null, over: Record<string, unknown> = {}, qty = 5) => ({
    companyId: w.companyId, branchId: w.branchId, entryType: "FINISHED_GOODS" as const, entryDate: DATE, fiscalYear: "2082/83", locationId: w.shop, issueEntryId: issueId,
    lines: [{ productId: w.rice, qty, unitId: w.unitId }], ...over,
  });
  // 100 rice in the store that cost 5 each (an opening balance with a rate), replacing the cost-less stock the world starts with
  const rice5 = async (tx: any, w: W) => {
    await tx.execute(sql`DELETE FROM "StockMovement" WHERE "productId" = ${w.rice}`);
    const [fy] = await tx.execute(sql`select id from "FiscalYear" where "companyId" = ${w.companyId}`);
    const [sd] = await tx.execute(sql`select id from "StockDetail" where "productId" = ${w.rice}`);
    const ob = await ins(tx, "StockOpeningBalance", { branchId: w.branchId, fiscalYearId: fy.id, stockDetailId: sd.id, quantity: 100, rate: 5, value: 500, updatedAt: NOW });
    await ins(tx, "StockMovement", { companyId: w.companyId, branchId: w.branchId, productId: w.rice, locationId: w.store, movementDate: "2025-07-17", qty: 100, sourceType: "OPENING_STOCK", sourceId: 1, sourceLineId: ob });
  };
  const issued = async (tx: any, w: W, qty = 10) => { const i = await svc.saveStockEntry(outgoing(w, "ISSUE", {}, qty), ACTOR, { tx }); await svc.confirmStockEntry(i.id, ACTOR, { tx }); return i; };
  const fails = async (p: Promise<unknown>, status: number, text: RegExp) => {
    const e: any = await p.then(() => null, (x) => x);
    expect(e, "expected the call to be refused").not.toBeNull();
    expect(e.status ?? e.statusCode).toBe(status);
    expect(String(e.message)).toMatch(text);
  };

  it("a draft moves nothing; confirming a transfer takes stock out of one location and puts it in the other; reversing restores both", async () => {
    await run(async (tx, w) => {
      const saved = await svc.saveStockEntry(transfer(w), ACTOR, { tx });
      expect(saved.entryNumber).toBeTruthy();
      expect(await on(tx, w, w.rice, w.store)).toBe(100);
      expect(await on(tx, w, w.rice, w.shop)).toBe(0);

      await svc.confirmStockEntry(saved.id, ACTOR, { tx });
      expect(await on(tx, w, w.rice, w.store)).toBe(70);
      expect(await on(tx, w, w.rice, w.shop)).toBe(30);
      const moves = (await tx.execute(sql`select qty::float as q from "StockMovement" where "sourceType" = 'STOCK_ENTRY' and "sourceId" = ${saved.id} order by q`)) as any[];
      expect(moves.map((m) => m.q)).toEqual([-30, 30]);

      await svc.reverseStockEntry(saved.id, ACTOR, { reason: "Entered by mistake" }, { tx });
      expect(await on(tx, w, w.rice, w.store)).toBe(100);
      expect(await on(tx, w, w.rice, w.shop)).toBe(0);
      const got = await svc.getStockEntry(saved.id, w.companyId, { tx });
      expect(got).toMatchObject({ state: "REVERSED", reversalReason: "Entered by mistake" });
      await fails(svc.reverseStockEntry(saved.id, ACTOR, { reason: "again" }, { tx }), 409, /already reversed/);
    });
  });

  it("refuses a transfer the source cannot cover, and a reversal the destination cannot cover", async () => {
    await run(async (tx, w) => {
      const big = await svc.saveStockEntry(transfer(w, {}, 150), ACTOR, { tx });
      await fails(svc.confirmStockEntry(big.id, ACTOR, { tx }), 409, /not enough stock/);
      expect(await on(tx, w, w.rice, w.store)).toBe(100);

      const ok = await svc.saveStockEntry(transfer(w), ACTOR, { tx });
      await svc.confirmStockEntry(ok.id, ACTOR, { tx });
      // the 30 now in the shop are sold on (a plain OUT row), so the transfer can no longer be undone
      await ins(tx, "StockMovement", { companyId: w.companyId, branchId: w.branchId, productId: w.rice, locationId: w.shop, movementDate: DATE, qty: -20, sourceType: "SALES_INVOICE", sourceId: 1, sourceLineId: 1 });
      await fails(svc.reverseStockEntry(ok.id, ACTOR, { reason: "wrong" }, { tx }), 409, /Cannot reverse: .*not enough stock/);
      expect(await svc.getStockEntry(ok.id, w.companyId, { tx })).toMatchObject({ state: "CONFIRMED" });
    });
  });

  it("checks the locations of a transfer", async () => {
    await run(async (tx, w) => {
      await fails(svc.saveStockEntry(transfer(w, { toLocationId: null }), ACTOR, { tx }), 400, /goods go to/);
      await fails(svc.saveStockEntry(transfer(w, { toLocationId: w.store }), ACTOR, { tx }), 400, /already in/);
      await fails(svc.saveStockEntry(transfer(w, { toLocationId: w.idle }), ACTOR, { tx }), 409, /not active/);
      await fails(svc.saveStockEntry(transfer(w, { toLocationId: w.foreignLocation }), ACTOR, { tx }), 404, /not found in this company/);
      await fails(svc.saveStockEntry(transfer(w, { direction: "DECREASE" }), ACTOR, { tx }), 400, /no direction or reason/);
    });
  });

  it("a transfer may start from stock that has no location", async () => {
    await run(async (tx, w) => {
      await ins(tx, "StockMovement", { companyId: w.companyId, branchId: w.branchId, productId: w.rice, locationId: null, movementDate: "2025-07-17", qty: 10, sourceType: "OPENING_STOCK", sourceId: 1, sourceLineId: 9 });
      const e = await svc.saveStockEntry(transfer(w, { locationId: null, toLocationId: w.shop }, 10), ACTOR, { tx });
      await svc.confirmStockEntry(e.id, ACTOR, { tx });
      expect(await on(tx, w, w.rice, null)).toBe(0);
      expect(await on(tx, w, w.rice, w.shop)).toBe(10);
    });
  });

  it("a decrease takes stock out, an increase puts it in, and each needs a direction and a reason", async () => {
    await run(async (tx, w) => {
      const dec = await svc.saveStockEntry(adjustment(w), ACTOR, { tx });
      await svc.confirmStockEntry(dec.id, ACTOR, { tx });
      expect(await on(tx, w, w.rice, w.store)).toBe(95);
      const inc = await svc.saveStockEntry(adjustment(w, { direction: "INCREASE", reason: "FOUND" }, 3), ACTOR, { tx });
      await svc.confirmStockEntry(inc.id, ACTOR, { tx });
      expect(await on(tx, w, w.rice, w.store)).toBe(98);
      await svc.reverseStockEntry(dec.id, ACTOR, { reason: "counted again" }, { tx });
      expect(await on(tx, w, w.rice, w.store)).toBe(103);

      await fails(svc.saveStockEntry(adjustment(w, { direction: null }), ACTOR, { tx }), 400, /increases or decreases/);
      await fails(svc.saveStockEntry(adjustment(w, { reason: null }), ACTOR, { tx }), 400, /reason/);
      await fails(svc.saveStockEntry(adjustment(w, { toLocationId: w.shop }), ACTOR, { tx }), 400, /no destination/);
    });
  });

  it("refuses a decrease the stock cannot cover, but Entry Control set to Ignore lets it through", async () => {
    await run(async (tx, w) => {
      const e = await svc.saveStockEntry(adjustment(w, {}, 130), ACTOR, { tx });
      await fails(svc.confirmStockEntry(e.id, ACTOR, { tx }), 409, /not enough stock/);
      await ins(tx, "EntryControl", { companyId: w.companyId, module: "STOCK_ADJUSTMENT", feature: "zeroStock", ruleLevel: "IGNORE", updatedAt: NOW });
      await svc.confirmStockEntry(e.id, ACTOR, { tx });
      expect(await on(tx, w, w.rice, w.store)).toBe(-30);
    });
  });

  it("batch and expiry follow the batch: a tracked product asks for them, and the batch moves with the transfer", async () => {
    await run(async (tx, w) => {
      const line = (extra: Record<string, unknown>) => [{ productId: w.medicine, qty: 5, unitId: w.unitId, ...extra }];
      const noBatch = await svc.saveStockEntry(transfer(w, { lines: line({}) }), ACTOR, { tx });
      await fails(svc.confirmStockEntry(noBatch.id, ACTOR, { tx }), 409, /batch-tracked/);
      const noExpiry = await svc.saveStockEntry(transfer(w, { lines: line({ batchNo: "B1" }) }), ACTOR, { tx });
      await fails(svc.confirmStockEntry(noExpiry.id, ACTOR, { tx }), 409, /expires/);
      const good = await svc.saveStockEntry(transfer(w, { lines: line({ batchNo: "B1", expiryDate: "2027-01-01" }) }), ACTOR, { tx });
      await svc.confirmStockEntry(good.id, ACTOR, { tx });
      expect(await on(tx, w, w.medicine, w.store, "B1")).toBe(15);
      expect(await on(tx, w, w.medicine, w.shop, "B1")).toBe(5);
      // a batch that is not in the store is not there to move
      const wrong = await svc.saveStockEntry(transfer(w, { lines: line({ batchNo: "NOPE", expiryDate: "2027-01-01" }) }), ACTOR, { tx });
      await fails(svc.confirmStockEntry(wrong.id, ACTOR, { tx }), 409, /batch NOPE/);
    });
  });

  it("a confirmed entry cannot be edited or deleted; a draft can be edited (type fixed) and deleted", async () => {
    await run(async (tx, w) => {
      const e = await svc.saveStockEntry(transfer(w), ACTOR, { tx });
      const edited = await svc.saveStockEntry({ ...transfer(w, {}, 40), id: e.id }, ACTOR, { tx });
      expect(edited.entryNumber).toBe(e.entryNumber);
      expect((await svc.getStockEntry(e.id, w.companyId, { tx })).lines.map((l) => Number(l.qty))).toEqual([40]);
      await fails(svc.saveStockEntry({ ...adjustment(w), id: e.id }, ACTOR, { tx }), 400, /type of a stock entry cannot be changed/);
      await svc.confirmStockEntry(e.id, ACTOR, { tx });
      await fails(svc.saveStockEntry({ ...transfer(w), id: e.id }, ACTOR, { tx }), 409, /cannot be edited/);
      await fails(svc.deleteStockEntry(e.id, ACTOR, { tx }), 409, /reverse it instead/);
      await fails(svc.confirmStockEntry(e.id, ACTOR, { tx }), 409, /already confirmed/);
      const draft = await svc.saveStockEntry(transfer(w), ACTOR, { tx });
      await svc.deleteStockEntry(draft.id, ACTOR, { tx });
      await fails(svc.getStockEntry(draft.id, w.companyId, { tx }), 404, /not found/);
    });
  });

  it("carries stock items only, and needs lines", async () => {
    await run(async (tx, w) => {
      await fails(svc.saveStockEntry(transfer(w, { lines: [{ productId: w.serviceId, qty: 1, unitId: w.unitId }] }), ACTOR, { tx }), 400, /stock items only/);
      await fails(svc.saveStockEntry(transfer(w, { lines: [] }), ACTOR, { tx }), 400, /at least one line/);
    });
  });

  it("a reversal needs a reason and cannot be dated before the entry; only confirmed entries reverse", async () => {
    await run(async (tx, w) => {
      const e = await svc.saveStockEntry(adjustment(w), ACTOR, { tx });
      await fails(svc.reverseStockEntry(e.id, ACTOR, { reason: "x" }, { tx }), 409, /Only a confirmed/);
      await svc.confirmStockEntry(e.id, ACTOR, { tx });
      await fails(svc.reverseStockEntry(e.id, ACTOR, { reason: "  " }, { tx }), 400, /reason/);
      await fails(svc.reverseStockEntry(e.id, ACTOR, { reason: "x", date: "2025-10-01" }, { tx }), 400, /before the entry/);
      await svc.reverseStockEntry(e.id, ACTOR, { reason: "x", date: "2025-10-20" }, { tx });
      const last = (await tx.execute(sql`select "movementDate"::text as d from "StockMovement" where "sourceType" = 'STOCK_ENTRY' and "sourceId" = ${e.id} order by id desc limit 1`)) as any[];
      expect(last[0].d).toBe("2025-10-20");
    });
  });

  it("numbers entries per branch and year, and lists by type and state", async () => {
    await run(async (tx, w) => {
      const a = await svc.saveStockEntry(transfer(w), ACTOR, { tx });
      const b = await svc.saveStockEntry(adjustment(w), ACTOR, { tx });
      expect(a.entryNumber).not.toBe(b.entryNumber);
      await svc.confirmStockEntry(b.id, ACTOR, { tx });
      await svc.reverseStockEntry(b.id, ACTOR, { reason: "undo" }, { tx });
      const list = (f: Record<string, unknown>) => svc.listStockEntries({ companyId: w.companyId, ...f }, { tx });
      expect((await list({})).map((r) => r.id).sort()).toEqual([a.id, b.id].sort());
      expect((await list({ entryType: "TRANSFER" })).map((r) => r.id)).toEqual([a.id]);
      expect((await list({ entryType: "ADJUSTMENT", status: "REVERSED" })).map((r) => r.id)).toEqual([b.id]);
      expect(await list({ status: "CONFIRMED" })).toEqual([]);
      expect((await list({ status: "DRAFT" })).map((r) => r.id)).toEqual([a.id]);
      expect((await list({ search: a.entryNumber }))[0]).toMatchObject({ id: a.id, entryType: "TRANSFER", locationName: "Store", toLocationName: "Shop", lineCount: 1, totalQty: "30.000000" });
    });
  });

  it("an issue hands goods to someone and a consumption uses them up: both take stock out at confirm, and reversing puts it back", async () => {
    await run(async (tx, w) => {
      const issue = await svc.saveStockEntry(outgoing(w, "ISSUE"), ACTOR, { tx });
      const use = await svc.saveStockEntry(outgoing(w, "CONSUMPTION", {}, 4), ACTOR, { tx });
      expect(await on(tx, w, w.rice, w.store)).toBe(100); // drafts move nothing
      await svc.confirmStockEntry(issue.id, ACTOR, { tx });
      await svc.confirmStockEntry(use.id, ACTOR, { tx });
      expect(await on(tx, w, w.rice, w.store)).toBe(86);
      const got = await svc.getStockEntry(issue.id, w.companyId, { tx });
      expect(got).toMatchObject({ entryType: "ISSUE", issuedTo: "Kitchen", state: "CONFIRMED", direction: null, reason: null, toLocationId: null });
      await svc.reverseStockEntry(issue.id, ACTOR, { reason: "issued by mistake" }, { tx });
      expect(await on(tx, w, w.rice, w.store)).toBe(96);
      expect(use.entryNumber).not.toBe(issue.entryNumber);
    });
  });

  it("an issue must say who it is for, a consumption need not; neither takes a destination, direction or reason", async () => {
    await run(async (tx, w) => {
      await fails(svc.saveStockEntry(outgoing(w, "ISSUE", { issuedTo: "  " }), ACTOR, { tx }), 400, /who the goods are issued to/);
      await fails(svc.saveStockEntry(outgoing(w, "ISSUE", { toLocationId: w.shop }), ACTOR, { tx }), 400, /no destination/);
      await fails(svc.saveStockEntry(outgoing(w, "CONSUMPTION", { direction: "DECREASE" }), ACTOR, { tx }), 400, /no direction or reason/);
      const plain = await svc.saveStockEntry(outgoing(w, "CONSUMPTION"), ACTOR, { tx });
      expect((await svc.getStockEntry(plain.id, w.companyId, { tx })).issuedTo).toBeNull();
      // a transfer and an adjustment ignore a recipient that was sent along
      const t = await svc.saveStockEntry(transfer(w, { issuedTo: "Someone" }), ACTOR, { tx });
      expect((await svc.getStockEntry(t.id, w.companyId, { tx })).issuedTo).toBeNull();
    });
  });

  it("an issue or consumption the stock cannot cover is refused; each type is listed on its own and numbered from its own series", async () => {
    await run(async (tx, w) => {
      const big = await svc.saveStockEntry(outgoing(w, "ISSUE", {}, 500), ACTOR, { tx });
      await fails(svc.confirmStockEntry(big.id, ACTOR, { tx }), 409, /on hand|enough|stock/i);
      expect(await on(tx, w, w.rice, w.store)).toBe(100);
      await svc.saveStockEntry(outgoing(w, "CONSUMPTION"), ACTOR, { tx });
      expect((await svc.listStockEntries({ companyId: w.companyId, entryType: "ISSUE" }, { tx })).map((r) => r.entryType)).toEqual(["ISSUE"]);
      expect((await svc.listStockEntries({ companyId: w.companyId, entryType: "CONSUMPTION" }, { tx })).map((r) => r.entryType)).toEqual(["CONSUMPTION"]);
      expect((await svc.listStockEntries({ companyId: w.companyId, search: "kitchen" }, { tx })).map((r) => r.entryType)).toEqual(["ISSUE"]);
      expect(svc.entryDocType("ISSUE")).toBe("STOCK_ISSUE"); expect(svc.entryDocType("CONSUMPTION")).toBe("STOCK_CONSUMPTION");
    });
  });

  it("an issue return brings issued goods back, never more than was issued and not yet returned", async () => {
    await run(async (tx, w) => {
      const issue = await svc.saveStockEntry(outgoing(w, "ISSUE"), ACTOR, { tx });
      await fails(svc.saveStockEntry(giveBack(w, issue.id), ACTOR, { tx }), 409, /not confirmed yet/);
      await svc.confirmStockEntry(issue.id, ACTOR, { tx });
      expect(await on(tx, w, w.rice, w.store)).toBe(90);

      const r1 = await svc.saveStockEntry(giveBack(w, issue.id), ACTOR, { tx });
      expect(await on(tx, w, w.rice, w.store)).toBe(90); // a draft moves nothing
      await svc.confirmStockEntry(r1.id, ACTOR, { tx });
      expect(await on(tx, w, w.rice, w.store)).toBe(94);
      expect(await svc.getStockEntry(r1.id, w.companyId, { tx })).toMatchObject({ entryType: "ISSUE_RETURN", issueEntryId: issue.id, issueEntryNumber: issue.entryNumber, state: "CONFIRMED" });

      await fails(svc.saveStockEntry(giveBack(w, issue.id, {}, 7), ACTOR, { tx }), 409, /only 6\.000000 left to return/);
      const open = await svc.listOpenIssues(w.companyId, w.branchId, { tx });
      expect(open.map((o) => [o.entryNumber, o.lines[0].remaining])).toEqual([[issue.entryNumber, "6.000000"]]);
      const r2 = await svc.saveStockEntry(giveBack(w, issue.id, {}, 6), ACTOR, { tx });
      await svc.confirmStockEntry(r2.id, ACTOR, { tx });
      expect(await on(tx, w, w.rice, w.store)).toBe(100);
      expect(await svc.listOpenIssues(w.companyId, w.branchId, { tx })).toEqual([]);

      // the issue cannot be reversed while returns stand; reversing a return frees its quantity again
      await fails(svc.reverseStockEntry(issue.id, ACTOR, { reason: "oops" }, { tx }), 409, /reverse the return first/);
      await svc.reverseStockEntry(r2.id, ACTOR, { reason: "not returned after all" }, { tx });
      expect(await on(tx, w, w.rice, w.store)).toBe(94);
      expect((await svc.listOpenIssues(w.companyId, w.branchId, { tx }))[0].lines[0].remaining).toBe("6.000000");
    });
  });

  it("an issue return must name a confirmed issue of this branch and only goods that were on it; other types take no issue", async () => {
    await run(async (tx, w) => {
      const issue = await svc.saveStockEntry(outgoing(w, "ISSUE"), ACTOR, { tx });
      await svc.confirmStockEntry(issue.id, ACTOR, { tx });
      await fails(svc.saveStockEntry(giveBack(w, issue.id, { issueEntryId: null }), ACTOR, { tx }), 400, /Choose the issue/);
      await fails(svc.saveStockEntry(giveBack(w, 999999), ACTOR, { tx }), 404, /Issue not found/);
      const use = await svc.saveStockEntry(outgoing(w, "CONSUMPTION"), ACTOR, { tx });
      await svc.confirmStockEntry(use.id, ACTOR, { tx });
      await fails(svc.saveStockEntry(giveBack(w, use.id), ACTOR, { tx }), 404, /Issue not found/); // a consumption cannot be returned
      await fails(svc.saveStockEntry(giveBack(w, issue.id, { lines: [{ productId: w.medicine, qty: 1, unitId: w.unitId, batchNo: "B1", expiryDate: "2027-01-01" }] }), ACTOR, { tx }), 409, /was not on the issue/);
    });
  });

  it("an issue keeps the cost each material was taken at; a material with no cost on record keeps none", async () => {
    await run(async (tx, w) => {
      await rice5(tx, w);
      const i = await svc.saveStockEntry(outgoing(w, "ISSUE", { lines: [
        { productId: w.rice, qty: 10, unitId: w.unitId }, { productId: w.medicine, qty: 2, unitId: w.unitId, batchNo: "B1", expiryDate: "2027-01-01" }] }), ACTOR, { tx });
      expect((await svc.getStockEntry(i.id, w.companyId, { tx })).lines.map((l: any) => l.consumedRate)).toEqual([null, null]); // nothing is costed before confirm
      await svc.confirmStockEntry(i.id, ACTOR, { tx });
      const got = await svc.getStockEntry(i.id, w.companyId, { tx });
      expect(got.lines.map((l: any) => [l.consumedRate, l.unitCost])).toEqual([["5.000000", null], [null, null]]); // the rate is kept, but an issue is never a receipt
    });
  });

  it("a finished goods receipt costs the goods: issued materials at their cost plus the factory costs, spread over what was received", async () => {
    await run(async (tx, w) => {
      await rice5(tx, w);
      const iss = await issued(tx, w, 10); // 10 rice at 5 = 50
      const fg = await svc.saveStockEntry(made(w, iss.id, { costs: [{ generalLedgerId: w.glId, amount: 100, remarks: "labour" }, { generalLedgerId: w.glId, amount: 50 }] }, 5), ACTOR, { tx });
      const draft = await svc.getStockEntry(fg.id, w.companyId, { tx });
      expect(draft.costing).toMatchObject({ materials: "50.00", factory: "150.00", total: "200.00", unitCost: "40.000000", problem: null });
      expect(draft.costs.map((c: any) => [c.amount, c.name])).toEqual([["100.00", "Purchases"], ["50.00", "Purchases"]]);
      expect(draft.lines[0].unitCost).toBeNull(); // the cost is fixed at confirm
      expect(await on(tx, w, w.rice, w.shop)).toBe(0);
      await svc.confirmStockEntry(fg.id, ACTOR, { tx });
      expect(await on(tx, w, w.rice, w.shop)).toBe(5);
      expect((await svc.getStockEntry(fg.id, w.companyId, { tx })).lines[0].unitCost).toBe("40.000000");
      // 100 bought at 5 plus 5 made at 40: 105 receipts worth 700, 95 on hand
      const v = (await valuation.stockValuation(tx, { companyId: w.companyId, branchId: w.branchId })).rows.find((r) => r.productId === w.rice)!;
      expect(v.qty).toBe("95.000000");
      expect(Number(v.value)).toBeCloseTo((700 / 105) * 95, 1);
      // reversing takes the goods out again and frees the issue
      await svc.reverseStockEntry(fg.id, ACTOR, { reason: "keyed twice" }, { tx });
      expect(await on(tx, w, w.rice, w.shop)).toBe(0);
      const again = await svc.saveStockEntry(made(w, iss.id), ACTOR, { tx });
      expect(again.id).not.toBe(fg.id);
    });
  });

  it("goods already returned are not part of the materials", async () => {
    await run(async (tx, w) => {
      await rice5(tx, w);
      const iss = await issued(tx, w, 10);
      const back = await svc.saveStockEntry(giveBack(w, iss.id, {}, 4), ACTOR, { tx });
      await svc.confirmStockEntry(back.id, ACTOR, { tx });
      const fg = await svc.saveStockEntry(made(w, iss.id, { costs: [{ generalLedgerId: w.glId, amount: 20 }] }, 5), ACTOR, { tx });
      // 6 rice kept at 5 = 30, plus 20 of factory cost, over 5 units
      expect((await svc.getStockEntry(fg.id, w.companyId, { tx })).costing).toMatchObject({ materials: "30.00", total: "50.00", unitCost: "10.000000" });
      await svc.confirmStockEntry(fg.id, ACTOR, { tx });
      expect((await svc.getStockEntry(fg.id, w.companyId, { tx })).lines[0].unitCost).toBe("10.000000");
    });
  });

  it("one issue feeds one receipt; the issue and its returns are locked while the receipt stands", async () => {
    await run(async (tx, w) => {
      await rice5(tx, w);
      const iss = await issued(tx, w, 10);
      await fails(svc.saveStockEntry(made(w, null), ACTOR, { tx }), 400, /Choose the issue/);
      await fails(svc.saveStockEntry(made(w, 999999), ACTOR, { tx }), 404, /Issue not found/);
      const draftIssue = await svc.saveStockEntry(outgoing(w, "ISSUE"), ACTOR, { tx });
      await fails(svc.saveStockEntry(made(w, draftIssue.id), ACTOR, { tx }), 409, /not confirmed yet/);
      const fg = await svc.saveStockEntry(made(w, iss.id), ACTOR, { tx });
      await fails(svc.saveStockEntry(made(w, iss.id), ACTOR, { tx }), 409, /one issue feeds one receipt/);
      expect((await svc.listIssuesForReceipt(w.companyId, w.branchId, null, { tx })).some((i) => i.id === iss.id)).toBe(false);
      expect((await svc.listIssuesForReceipt(w.companyId, w.branchId, fg.id, { tx })).find((i) => i.id === iss.id)).toMatchObject({ materials: "50.00", unknownCost: false });
      await svc.confirmStockEntry(fg.id, ACTOR, { tx });
      expect((await svc.listOpenIssues(w.companyId, w.branchId, { tx })).some((i) => i.id === iss.id)).toBe(false); // nothing left to return
      await fails(svc.saveStockEntry(giveBack(w, iss.id), ACTOR, { tx }), 409, /used up by finished goods receipt/);
      await fails(svc.reverseStockEntry(iss.id, ACTOR, { reason: "wrong" }, { tx }), 409, /reverse the receipt first/);
      await svc.reverseStockEntry(fg.id, ACTOR, { reason: "wrong" }, { tx });
      await svc.reverseStockEntry(iss.id, ACTOR, { reason: "wrong" }, { tx }); // free again
    });
  });

  it("refuses a receipt whose cost cannot be worked out, and bad factory costs", async () => {
    await run(async (tx, w) => {
      // the medicine has no cost on record: its issue carries no cost, so with no factory cost either there is nothing to put on the goods
      const med = await svc.saveStockEntry(outgoing(w, "ISSUE", { lines: [{ productId: w.medicine, qty: 2, unitId: w.unitId, batchNo: "B1", expiryDate: "2027-01-01" }] }), ACTOR, { tx });
      await svc.confirmStockEntry(med.id, ACTOR, { tx });
      const fg = await svc.saveStockEntry(made(w, med.id), ACTOR, { tx });
      expect((await svc.getStockEntry(fg.id, w.companyId, { tx })).costing?.problem).toMatch(/no cost on record/);
      await fails(svc.confirmStockEntry(fg.id, ACTOR, { tx }), 409, /no cost on record/);
      await rice5(tx, w);
      const iss = await issued(tx, w, 10);
      await fails(svc.saveStockEntry(made(w, iss.id, { costs: [{ generalLedgerId: w.otherGl, amount: 5 }] }), ACTOR, { tx }), 404, /ledger not found/);
      await fails(svc.saveStockEntry(made(w, iss.id, { costs: [{ generalLedgerId: w.glId, amount: 0 }] }), ACTOR, { tx }), 400, /more than zero/);
      await fails(svc.saveStockEntry(outgoing(w, "ISSUE", { costs: [{ generalLedgerId: w.glId, amount: 5 }] }), ACTOR, { tx }), 400, /Only a finished goods receipt/);
      // editing a draft replaces its costs
      const ok = await svc.saveStockEntry(made(w, iss.id, { costs: [{ generalLedgerId: w.glId, amount: 5 }] }), ACTOR, { tx });
      await svc.saveStockEntry(made(w, iss.id, { id: ok.id, costs: [{ generalLedgerId: w.glId, amount: 7 }, { generalLedgerId: w.glId, amount: 8 }] }), ACTOR, { tx });
      expect((await svc.getStockEntry(ok.id, w.companyId, { tx })).costs.map((c: any) => c.amount)).toEqual(["7.00", "8.00"]);
    });
  });

  it("a posted service bill (wages, power...) can be tagged as a factory cost: its amount without VAT, used once", async () => {
    await run(async (tx, w) => {
      await rice5(tx, w);
      const bill = async (over: Record<string, unknown> = {}) => ins(tx, "PurchaseBill", { companyId: w.companyId, branchId: w.branchId, purchaseType: "SERVICE_PURCHASE_OTHERS", invoiceNumber: `SB${Math.random().toString(36).slice(2, 8)}`, invoiceDate: DATE, fiscalYear: "2082/83",
        vendorGLId: w.glId, basicAmount: 300, termAmount: 39, totalAmount: 339, updatedAt: NOW,
        ...(over.isPosted === false ? {} : { isPosted: true, journalVoucherId: await ins(tx, "JournalVoucher", { companyId: w.companyId, branchId: w.branchId, voucherNumber: `JV${Math.random().toString(36).slice(2, 8)}`, voucherDate: DATE, fiscalYear: "2082/83", isPosted: true, updatedAt: NOW }) }), ...over });
      const wages = await bill();
      const iss = await issued(tx, w, 10); // 50 of rice
      const fg = await svc.saveStockEntry(made(w, iss.id, { costs: [{ generalLedgerId: w.glId, purchaseBillId: wages, amount: 1 }, { generalLedgerId: w.glId, amount: 50 }] }, 5), ACTOR, { tx });
      const got = await svc.getStockEntry(fg.id, w.companyId, { tx });
      expect(got.costs.map((c: any) => c.amount)).toEqual(["300.00", "50.00"]); // the typed 1 is ignored: the bill decides
      expect(got.costing).toMatchObject({ materials: "50.00", factory: "350.00", total: "400.00", unitCost: "80.000000" });
      // listed for the draft's own receipt, hidden for everyone else
      expect((await svc.listCostBills(w.companyId, w.branchId, fg.id, { tx })).map((b) => b.id)).toContain(wages);
      expect((await svc.listCostBills(w.companyId, w.branchId, null, { tx })).map((b) => b.id)).not.toContain(wages);
      const iss2 = await issued(tx, w, 5);
      await fails(svc.saveStockEntry(made(w, iss2.id, { costs: [{ generalLedgerId: w.glId, purchaseBillId: wages }] }), ACTOR, { tx }), 409, /already a factory cost of receipt/);
      await fails(svc.saveStockEntry(made(w, iss2.id, { costs: [{ generalLedgerId: w.glId, purchaseBillId: wages }, { generalLedgerId: w.glId, purchaseBillId: wages }] }), ACTOR, { tx }), 400, /listed twice/);
      await fails(svc.saveStockEntry(made(w, iss2.id, { costs: [{ generalLedgerId: w.glId, purchaseBillId: await bill({ purchaseType: "GOODS_PURCHASE_OTHERS" }) }] }), ACTOR, { tx }), 400, /not a service purchase bill/);
      await fails(svc.saveStockEntry(made(w, iss2.id, { costs: [{ generalLedgerId: w.glId, purchaseBillId: await bill({ isPosted: false }) }] }), ACTOR, { tx }), 409, /not posted yet/);
      await svc.confirmStockEntry(fg.id, ACTOR, { tx });
      expect((await svc.getStockEntry(fg.id, w.companyId, { tx })).lines[0].unitCost).toBe("80.000000");
      // a bill posted under the "terms are cost" rule: a 20 discount on its line comes off the factory cost
      const discounted = await bill({ isPosted: false, costIncludesTerms: true }); // the line goes in while it is still a draft
      await ins(tx, "PurchaseBillLine", { purchaseBillId: discounted, lineNumber: 1, productId: w.serviceId, qty: 1, unitId: w.unitId, rate: 300, basicAmount: 300, allocatedTermAmount: -20, landedAmount: 280, landedRate: 280 });
      const jv = await ins(tx, "JournalVoucher", { companyId: w.companyId, branchId: w.branchId, voucherNumber: `JV${Math.random().toString(36).slice(2, 8)}`, voucherDate: DATE, fiscalYear: "2082/83", isPosted: true, updatedAt: NOW });
      await tx.execute(sql`update "PurchaseBill" set "isPosted" = true, "journalVoucherId" = ${jv} where id = ${discounted}`);
      expect((await svc.listCostBills(w.companyId, w.branchId, null, { tx })).find((b) => b.id === discounted)?.amount).toBe("280.00");
      // reversing the receipt gives the bill back
      await svc.reverseStockEntry(fg.id, ACTOR, { reason: "wrong" }, { tx });
      expect((await svc.listCostBills(w.companyId, w.branchId, null, { tx })).map((b) => b.id)).toContain(wages);
    });
  });

  it("a finished goods receipt that was moved on cannot be reversed when the stock is gone", async () => {
    await run(async (tx, w) => {
      await rice5(tx, w);
      const iss = await issued(tx, w, 10);
      const fg = await svc.saveStockEntry(made(w, iss.id), ACTOR, { tx });
      await svc.confirmStockEntry(fg.id, ACTOR, { tx });
      const use = await svc.saveStockEntry(outgoing(w, "CONSUMPTION", { locationId: w.shop }, 5), ACTOR, { tx });
      await svc.confirmStockEntry(use.id, ACTOR, { tx });
      await fails(svc.reverseStockEntry(fg.id, ACTOR, { reason: "wrong" }, { tx }), 409, /Cannot reverse/);
    });
  });

  it("the database refuses a malformed entry (a transfer to its own location, an adjustment without a reason)", async () => {
    await run(async (tx, w) => {
      const head = { companyId: w.companyId, branchId: w.branchId, entryNumber: "X1", entryDate: DATE, fiscalYear: "2082/83", updatedAt: NOW };
      await expect(tx.transaction((n: any) => ins(n, "StockEntry", { ...head, entryType: "TRANSFER", locationId: w.store, toLocationId: w.store }))).rejects.toThrow();
      await expect(tx.transaction((n: any) => ins(n, "StockEntry", { ...head, entryType: "ADJUSTMENT", locationId: w.store, direction: "DECREASE" }))).rejects.toThrow();
      await expect(tx.transaction((n: any) => ins(n, "StockEntry", { ...head, entryType: "TRANSFER", locationId: w.store, toLocationId: w.foreignLocation }))).rejects.toThrow();
      await expect(tx.transaction((n: any) => ins(n, "StockEntry", { ...head, entryType: "ISSUE", locationId: w.store, direction: "DECREASE" }))).rejects.toThrow();
      await expect(tx.transaction((n: any) => ins(n, "StockEntry", { ...head, entryType: "CONSUMPTION", locationId: w.store, toLocationId: w.shop }))).rejects.toThrow();
      await expect(tx.transaction((n: any) => ins(n, "StockEntry", { ...head, entryType: "ISSUE_RETURN", locationId: w.store }))).rejects.toThrow(); // a return names its issue
      await expect(tx.transaction((n: any) => ins(n, "StockEntry", { ...head, entryType: "FINISHED_GOODS", locationId: w.store, reason: "FOUND" }))).rejects.toThrow();
    });
  });

  const count = (w: W, lines: { productId: number; qty: number; batchNo?: string; expiryDate?: string }[], over: Record<string, unknown> = {}) => ({
    companyId: w.companyId, branchId: w.branchId, entryType: "PHYSICAL" as const, entryDate: DATE, fiscalYear: "2082/83", locationId: w.store,
    lines: lines.map((l) => ({ unitId: w.unitId, ...l })), ...over,
  });

  it("a physical count moves only the difference, zero included, and reversing puts the books back", () => run(async (tx, w) => {
    const c = await svc.saveStockEntry(count(w, [{ productId: w.rice, qty: 90 }, { productId: w.medicine, qty: 0, batchNo: "B1", expiryDate: "2027-01-01" }]), ACTOR, { tx });
    expect((await svc.getStockEntry(c.id, w.companyId, { tx })).lines.map((l) => Number(l.bookQty))).toEqual([100, 20]);
    expect(await on(tx, w, w.rice, w.store)).toBe(100); // a draft moves nothing
    await svc.confirmStockEntry(c.id, ACTOR, { tx });
    expect(await on(tx, w, w.rice, w.store)).toBe(90);
    expect(await on(tx, w, w.medicine, w.store, "B1")).toBe(0);
    await svc.reverseStockEntry(c.id, ACTOR, { reason: "counted again" }, { tx });
    expect(await on(tx, w, w.rice, w.store)).toBe(100);
    expect(await on(tx, w, w.medicine, w.store, "B1")).toBe(20);
  }));

  it("a surplus comes in, and the book quantity is taken again at confirm", () => run(async (tx, w) => {
    const c = await svc.saveStockEntry(count(w, [{ productId: w.rice, qty: 108 }]), ACTOR, { tx });
    const t = await svc.saveStockEntry(transfer(w), ACTOR, { tx }); // 30 leave the store after the draft was saved
    await svc.confirmStockEntry(t.id, ACTOR, { tx });
    await svc.confirmStockEntry(c.id, ACTOR, { tx });
    expect(await on(tx, w, w.rice, w.store)).toBe(108);
    expect(Number((await svc.getStockEntry(c.id, w.companyId, { tx })).lines[0].bookQty)).toBe(70);
  }));

  it("the count sheet lists what the location holds on the date; the same item cannot be counted twice", () => run(async (tx, w) => {
    const sheet = await svc.countSheet(w.companyId, w.branchId, w.store, DATE, { tx });
    expect(sheet.map((r) => [r.productId, r.batchNo, Number(r.qty)])).toEqual([[w.rice, null, 100], [w.medicine, "B1", 20]]);
    expect(await svc.countSheet(w.companyId, w.branchId, w.shop, DATE, { tx })).toEqual([]);
    expect(await svc.countSheet(w.companyId, w.branchId, w.store, "2025-07-16", { tx })).toEqual([]);
    await fails(svc.saveStockEntry(count(w, [{ productId: w.rice, qty: 1 }, { productId: w.rice, qty: 2 }]), ACTOR, { tx }), 400, /already counted on line 1/);
  }));
});
