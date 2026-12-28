import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { DB_READY, seededContext, startApi, uniq, type Res } from "./helpers";

// The purchase documents over HTTP: Order -> Challan -> Bill. The business rules themselves are covered by tests/service.purchase.test.ts;
// these tests prove the ROUTES: they reach the service, scope every document to the company in the URL, refuse wrong input with a 400
// (never a 500), answer { result, document }, and the screens' read side (lists, whole documents, pick-lists) tells the truth.
// The world is built in a throw-away INACTIVE company (it never shows in the header switcher) and removed afterwards.
describe.skipIf(!DB_READY)("Purchase documents (API)", () => {
  let call: (m: string, p: string, b?: unknown) => Promise<Res>;
  let close: () => Promise<void>;
  let db: any;
  let otherCompanyId = 0, seededUserId = 0;
  const tag = uniq();
  const c = (s: string) => `${s}${tag}`.slice(0, 20);
  const W: Record<string, number> = {};
  const NOW = sql`now()`;

  const ins = async (table: string, vals: Record<string, unknown>) => {
    const keys = Object.keys(vals);
    const r = (await db.execute(sql`insert into ${sql.identifier(table)} (${sql.join(keys.map((k) => sql.identifier(k)), sql`, `)}) values (${sql.join(keys.map((k) => sql`${vals[k]}`), sql`, `)}) returning id`)) as any[];
    return r[0].id as number;
  };
  const rowsOf = async (q: any) => (await db.execute(q)) as any[];
  const n2 = (v: any) => Number(v).toFixed(2);

  // ---- URL helpers ----
  const qs = (extra = "") => `companyId=${W.co}${extra}`;
  const base = (kind: string) => `/api/purchase/${kind}`;
  const get = (kind: string, id: number, cid = W.co) => call("GET", `${base(kind)}/${id}?companyId=${cid}`);
  const list = (kind: string, extra = "", cid = W.co) => call("GET", `${base(kind)}?companyId=${cid}${extra}`);
  const act = (kind: string, id: number, action: string, body?: unknown, cid = W.co) => call("POST", `${base(kind)}/${id}/${action}?companyId=${cid}`, body ?? {});
  const del = (kind: string, id: number, cid = W.co) => call("DELETE", `${base(kind)}/${id}?companyId=${cid}`);

  // ---- builders ----
  const orderBody = (over: Record<string, unknown> = {}) => ({
    companyId: W.co, branchId: W.br, orderDate: "2025-10-01", vendorGLId: W.vendor,
    lines: [{ productId: W.rice, qty: 10, rate: 100 }, { productId: W.oil, qty: 5, rate: 200 }], ...over,
  });
  const standardTerms = () => [{ termId: W.tDisc }, { termId: W.tFreight, inputAmount: 100 }, { termId: W.tVat }];
  const mkOrder = async (over: Record<string, unknown> = {}, approve = true) => {
    const r = await call("POST", base("orders"), orderBody(over));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    if (approve) expect((await act("orders", r.body.result.id, "approve")).status).toBe(200);
    return r.body.result as { id: number; orderNumber: string };
  };
  const challanBody = (over: Record<string, unknown> = {}) => ({
    companyId: W.co, branchId: W.br, challanDate: "2025-10-10", vendorGLId: W.vendor, lines: [{ productId: W.rice, qty: 10 }, { productId: W.oil, qty: 5 }], ...over,
  });
  const mkChallan = async (over: Record<string, unknown> = {}, confirm = true) => {
    const r = await call("POST", base("challans"), challanBody(over));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    if (confirm) expect((await act("challans", r.body.result.id, "confirm")).status).toBe(200);
    return r.body.result as { id: number; challanNumber: string };
  };
  const billBody = (over: Record<string, unknown> = {}) => ({
    companyId: W.co, branchId: W.br, invoiceDate: "2025-10-14", vendorGLId: W.vendor,
    lines: [{ productId: W.rice, qty: 10, rate: 100 }, { productId: W.oil, qty: 5, rate: 200 }], ...over,
  });
  const mkBill = async (over: Record<string, unknown> = {}) => {
    const r = await call("POST", base("bills"), billBody(over));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.result as { id: number; invoiceNumber: string };
  };
  const voucherOf = async (jvId: number) => {
    const rows = await rowsOf(sql`select "generalLedgerId" as gl, debit, credit from "JournalVoucherLine" where "journalVoucherId" = ${jvId} order by "lineNumber"`);
    return { rows, dr: n2(rows.reduce((a, r) => a + Number(r.debit), 0)), cr: n2(rows.reduce((a, r) => a + Number(r.credit), 0)) };
  };

  beforeAll(async () => {
    ({ call, close } = await startApi());
    ({ db } = await import("../server/db"));
    const ctx = (await call("GET", "/api/context")).body;
    seededUserId = ctx.user.id;
    ({ companyId: otherCompanyId } = (await seededContext(call)) as any);

    W.co = await ins("Company", { code: c("T"), name: `ZZ Purchase Test ${tag}`, isActive: false, updatedAt: NOW });
    W.br = await ins("Branch", { companyId: W.co, code: c("B"), name: "Branch", updatedAt: NOW });
    W.br2 = await ins("Branch", { companyId: W.co, code: c("B2"), name: "Branch Two", updatedAt: NOW });
    W.fy = await ins("FiscalYear", { companyId: W.co, code: "2082/83", startDate: "2025-07-17", endDate: "2026-07-16", isCurrent: true, updatedAt: NOW });
    const grp = await ins("AccountGroup", { companyId: W.co, code: c("G"), description: "Grp", type: "EXPENSE", updatedAt: NOW });
    const sg = await ins("AccountSubGroup", { code: c("S"), description: "Sub", accountGroupId: grp, updatedAt: NOW });
    const gl = (code: string, normal = "DEBIT", extra: Record<string, unknown> = {}) => ins("GeneralLedger", { companyId: W.co, code: c(code), name: code, accountGroupId: grp, accountSubGroupId: sg, normalBalance: normal, updatedAt: NOW, ...extra });
    W.vendor = await gl("VEND", "CREDIT");
    W.vendor2 = await gl("VENDB", "CREDIT");
    W.purchase = await gl("PURCH"); W.vat = await gl("VAT"); W.freight = await gl("FREIGHT"); W.discount = await gl("DISC", "CREDIT"); W.duty = await gl("DUTY");
    W.sub = await ins("SubLedger", { code: c("SL"), name: "Vendor sub", generalLedgerId: W.vendor, updatedAt: NOW });
    W.agent = await ins("Agent", { companyId: W.co, code: c("AG").slice(0, 10), name: "Agent", updatedAt: NOW });
    W.pcs = await ins("ProductUnit", { companyId: W.co, code: c("PCS").slice(0, 10), name: `Pcs ${tag}`, updatedAt: NOW });
    W.box = await ins("ProductUnit", { companyId: W.co, code: c("BOX").slice(0, 10), name: `Box ${tag}`, updatedAt: NOW });
    const pg = await ins("ProductGroup", { companyId: W.co, code: c("PG"), name: "PG", updatedAt: NOW });
    const psg = await ins("ProductSubGroup", { code: c("PSG"), name: "PSG", productGroupId: pg, updatedAt: NOW });
    const prod = async (code: string, type: string, extra: Record<string, unknown> = {}) => {
      const id = await ins("Product", { companyId: W.co, code: c(code).slice(0, 10), description: code, type, productSubGroupId: psg, updatedAt: NOW });
      if (type === "STOCK") W[`${code}Sd`] = await ins("StockDetail", { productId: id, baseUnitId: W.pcs, purchaseGLId: W.purchase, updatedAt: NOW, ...extra });
      else await ins("NonStockDetail", { productId: id, unitId: W.pcs, salesGLId: W.purchase, purchaseGLId: W.purchase, updatedAt: NOW });
      return id;
    };
    W.rice = await prod("rice", "STOCK"); W.oil = await prod("oil", "STOCK"); W.med = await prod("med", "STOCK", { tracksBatch: true, tracksExpiry: true }); W.consult = await prod("consult", "NON_STOCK");
    await ins("AlternateUnit", { stockDetailId: W.riceSd, unitId: W.box, conversionFactor: 12 });
    W.loc = await ins("Location", { companyId: W.co, code: c("LOC").slice(0, 10), name: "Store", updatedAt: NOW });
    const term = (code: string, o: Record<string, unknown>) => ins("PurchaseTerm", { companyId: W.co, code: c(code), name: code, updatedAt: NOW, ...o });
    W.tDisc = await term("DISC10", { nature: "DEDUCTIVE", sequence: 10, defaultCalcType: "PERCENT", defaultValue: 10, generalLedgerId: W.discount });
    W.tFreight = await term("FRT", { nature: "ADDITIVE", sequence: 20, defaultCalcType: "AMOUNT", distributeToLines: true, allocationBasis: "VALUE", generalLedgerId: W.freight });
    W.tVat = await term("VAT13", { nature: "ADDITIVE", sequence: 30, defaultCalcType: "PERCENT", defaultValue: 13, calcBase: "RUNNING_TOTAL", generalLedgerId: W.vat });
    W.tFixed = await term("FIXED5", { nature: "ADDITIVE", sequence: 40, defaultCalcType: "PERCENT", defaultValue: 5, isEditable: false, generalLedgerId: W.vat });
    W.tRound = await term("ROUND", { nature: "ADDITIVE", category: "ROUNDED", sequence: 900, defaultCalcType: "AMOUNT", defaultValue: 0, calcBase: "RUNNING_TOTAL", generalLedgerId: W.discount });
    W.tLate = await term("LATE", { nature: "ADDITIVE", sequence: 950, defaultCalcType: "AMOUNT", defaultValue: 0, generalLedgerId: W.freight });
    W.tDuty = await term("DUTY", { nature: "ADDITIVE", category: "COSTING", sequence: 10, defaultCalcType: "AMOUNT", distributeToLines: true, allocationBasis: "QUANTITY", generalLedgerId: W.duty });
  });

  afterAll(async () => {
    if (W.co) {
      // Everything of the throw-away company, children before parents. Triggers and foreign keys are switched off for this one transaction
      // (the test database user is a superuser) so the order of the deletes does not matter and posted documents can be removed.
      await db.transaction(async (tx: any) => {
        const co = W.co;
        await tx.execute(sql`set local session_replication_role = replica`);
        const byDoc = (child: string, fk: string, parent: string) => tx.execute(sql`delete from ${sql.identifier(child)} where ${sql.identifier(fk)} in (select id from ${sql.identifier(parent)} where "companyId" = ${co})`);
        for (const t of ["NumberCounter", "NumberSeriesUser", "NumberSeriesBranch"]) await byDoc(t, "seriesId", "NumberSeries");
        await tx.execute(sql`delete from "NumberSeries" where "companyId" = ${co}`);
        await tx.execute(sql`delete from "PurchaseDocumentTermAllocation" where "documentTermId" in (select id from "PurchaseDocumentTerm" where "companyId" = ${co})`);
        await tx.execute(sql`delete from "PurchaseDocumentTerm" where "companyId" = ${co}`);
        await byDoc("PurchaseBillImportDetail", "purchaseBillId", "PurchaseBill");
        await byDoc("PurchaseBillLine", "purchaseBillId", "PurchaseBill");
        await tx.execute(sql`delete from "PurchaseBill" where "companyId" = ${co}`);
        await byDoc("JournalVoucherLine", "journalVoucherId", "JournalVoucher");
        await tx.execute(sql`delete from "JournalVoucher" where "companyId" = ${co}`);
        await byDoc("PurchaseChallanLine", "purchaseChallanId", "PurchaseChallan");
        await tx.execute(sql`delete from "PurchaseChallan" where "companyId" = ${co}`);
        await byDoc("PurchaseOrderLine", "purchaseOrderId", "PurchaseOrder");
        await tx.execute(sql`delete from "PurchaseOrder" where "companyId" = ${co}`);
        await tx.execute(sql`delete from "AlternateUnit" where "stockDetailId" in (select sd.id from "StockDetail" sd join "Product" p on p.id = sd."productId" where p."companyId" = ${co})`);
        await tx.execute(sql`delete from "StockDetail" where "productId" in (select id from "Product" where "companyId" = ${co})`);
        await tx.execute(sql`delete from "NonStockDetail" where "productId" in (select id from "Product" where "companyId" = ${co})`);
        await tx.execute(sql`delete from "Product" where "companyId" = ${co}`);
        await tx.execute(sql`delete from "ProductSubGroup" where "productGroupId" in (select id from "ProductGroup" where "companyId" = ${co})`);
        for (const t of ["ProductGroup", "ProductUnit", "Location", "PurchaseTerm", "Agent"]) await tx.execute(sql`delete from ${sql.identifier(t)} where "companyId" = ${co}`);
        await tx.execute(sql`delete from "SubLedger" where "generalLedgerId" in (select id from "GeneralLedger" where "companyId" = ${co})`);
        await tx.execute(sql`delete from "GeneralLedger" where "companyId" = ${co}`);
        await tx.execute(sql`delete from "AccountSubGroup" where "accountGroupId" in (select id from "AccountGroup" where "companyId" = ${co})`);
        for (const t of ["AccountGroup", "FiscalYear", "Branch"]) await tx.execute(sql`delete from ${sql.identifier(t)} where "companyId" = ${co}`);
        await tx.execute(sql`delete from "Company" where id = ${co}`);
      });
    }
    await close();
  });

  // =====================================================================================================================
  describe("pick-lists", () => {
    it("lookups: this company's vendors, products (with alternate units and tracking), units, locations, terms and fiscal years only", async () => {
      const r = await call("GET", `/api/purchase/lookups?${qs()}`);
      expect(r.status).toBe(200);
      const b = r.body;
      expect(b.vendors.map((v: any) => v.id)).toEqual(expect.arrayContaining([W.vendor, W.vendor2, W.purchase]));
      expect(b.subLedgers.map((s: any) => s.id)).toEqual([W.sub]);
      expect(b.agents.map((a: any) => a.id)).toEqual([W.agent]);
      const rice = b.products.find((p: any) => p.id === W.rice);
      expect(rice).toMatchObject({ type: "STOCK", baseUnitId: W.pcs, tracksBatch: false });
      expect(rice.alternateUnits).toEqual([{ unitId: W.box, conversionFactor: "12.000000" }]);
      expect(b.products.find((p: any) => p.id === W.med)).toMatchObject({ tracksBatch: true, tracksExpiry: true });
      expect(b.products.find((p: any) => p.id === W.consult)).toMatchObject({ type: "NON_STOCK", baseUnitId: W.pcs });
      expect(b.units.map((u: any) => u.id).sort()).toEqual([W.pcs, W.box].sort());
      expect(b.locations.map((l: any) => l.id)).toEqual([W.loc]);
      expect(b.terms.map((t: any) => t.id).sort()).toEqual([W.tDisc, W.tFreight, W.tVat, W.tFixed, W.tRound, W.tLate, W.tDuty].sort());
      expect(b.terms.find((t: any) => t.id === W.tDuty)).toMatchObject({ category: "COSTING", nature: "ADDITIVE", distributeToLines: true });
      expect(b.fiscalYears).toEqual([{ id: W.fy, code: "2082/83", startDate: "2025-07-17", endDate: "2026-07-16", isActive: true, isClosed: false, isCurrent: true }]);
      // nothing of another company leaks in
      const other = (await call("GET", `/api/purchase/lookups?companyId=${otherCompanyId}`)).body;
      const ids = (rows: any[]) => new Set(rows.map((x) => x.id));
      for (const k of ["vendors", "products", "units", "terms", "locations"] as const) {
        const mine = ids(b[k]);
        expect(other[k].some((x: any) => mine.has(x.id)), k).toBe(false);
      }
    });

    it("lookups needs a company", async () => {
      expect((await call("GET", "/api/purchase/lookups")).status).toBe(400);
      expect((await call("GET", "/api/purchase/lookups?companyId=abc")).status).toBe(400);
    });
  });

  // =====================================================================================================================
  describe("number series on documents", () => {
    const mkSeries = async (documentType: string, over: Record<string, unknown> = {}) => {
      const r = await call("POST", "/api/number-series", { companyId: W.co, documentType, name: `S${uniq()}`, prefix: "X-", padding: 3, mode: "AUTOMATIC", ...over });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return r.body as { id: number; name: string };
    };
    const off = (id: number) => db.execute(sql`update "NumberSeries" set "isActive" = false, "isDefault" = false where id = ${id}`);

    it("an order takes its number from the default series, and saving it again does not change the number", async () => {
      const s = await mkSeries("PURCHASE_ORDER", { prefix: "PO-", startNumber: 5, isDefault: true });
      const a = await mkOrder({}, false), b = await mkOrder({}, false);
      expect([a.orderNumber, b.orderNumber]).toEqual(["PO-005", "PO-006"]);
      expect((await get("orders", a.id)).body.numberSeriesId).toBe(s.id);
      const again = await call("PUT", `${base("orders")}/${a.id}?${qs()}`, orderBody({ orderNumber: "PO-005" }));
      expect(again.body.result.orderNumber).toBe("PO-005");
      const typedOnAuto = await call("PUT", `${base("orders")}/${a.id}?${qs()}`, orderBody({ orderNumber: "MINE-1" }));
      expect(typedOnAuto.body.result.orderNumber).toBe("PO-005"); // an automatic series does not let the number be overtyped
      await off(s.id);
    });

    it("a suggested series keeps what the user typed; a manual series needs a number; another series can be chosen per document", async () => {
      const sug = await mkSeries("PURCHASE_CHALLAN", { prefix: "CH-", mode: "SUGGESTED" });
      const typed = await mkChallan({ numberSeriesId: sug.id, challanNumber: "MY-77" }, false);
      expect(typed.challanNumber).toBe("MY-77");
      const given = await mkChallan({ numberSeriesId: sug.id }, false);
      expect(given.challanNumber).toBe("CH-001");
      const man = await mkSeries("PURCHASE_CHALLAN", { mode: "MANUAL", prefix: "" });
      const none = await call("POST", base("challans"), challanBody({ numberSeriesId: man.id }));
      expect(none.status).toBe(400);
      const ok = await mkChallan({ numberSeriesId: man.id, challanNumber: "FREE/1" }, false);
      expect(ok.challanNumber).toBe("FREE/1");
      await off(sug.id); await off(man.id);
    });

    it("a series made for another kind of document or switched off is refused", async () => {
      const bill = await mkSeries("PURCHASE_BILL");
      const r = await call("POST", base("orders"), orderBody({ numberSeriesId: bill.id }));
      expect(r.status).toBe(409);
      await off(bill.id);
      const gone = await call("POST", base("challans"), challanBody({ numberSeriesId: bill.id }));
      expect(gone.status).toBe(409);
    });
  });

  // =====================================================================================================================
  describe("purchase order", () => {
    it("create: 201 { result, document } with numbering, priced terms and the line / term detail a screen shows", async () => {
      const r = await call("POST", base("orders"), orderBody({ terms: standardTerms(), remarks: "first" }));
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body.result).toMatchObject({ orderNumber: "0001", fiscalYear: "2082/83", basicAmount: "2000.00", termAmount: "147.00", totalAmount: "2147.00" });
      const d = r.body.document;
      expect(d).toMatchObject({ id: r.body.result.id, status: "DRAFT", orderNumber: "0001", orderDate: "2025-10-01", vendorGLId: W.vendor, vendorCode: c("VEND"), branchName: "BRANCH", remarks: "first", totalAmount: "2147.00" });
      expect(d.lines).toHaveLength(2);
      expect(d.lines[0]).toMatchObject({ lineNumber: 1, productId: W.rice, productCode: c("rice").slice(0, 10), unitCode: c("PCS").slice(0, 10), qty: "10.000000", rate: "100.000000", basicAmount: "1000.00", received: "0.000000", pendingToReceive: "10.000000", pendingToBill: "10.000000" });
      expect(d.terms.map((t: any) => [t.termCode, t.nature, n2(t.finalAmount)])).toEqual([[c("DISC10"), "DEDUCTIVE", "200.00"], [c("FRT"), "ADDITIVE", "100.00"], [c("VAT13"), "ADDITIVE", "247.00"]]);
      const next = await call("POST", base("orders"), orderBody());
      expect(next.body.result.orderNumber).toBe("0002");
      expect((await get("orders", d.id)).body.orderNumber).toBe("0001");
    });

    it("a term the master marks as not editable takes its master value and refuses a changed rate, type or own amount", async () => {
      const ok = await call("POST", base("orders"), orderBody({ terms: [{ termId: W.tFixed }] }));
      expect(ok.status, JSON.stringify(ok.body)).toBe(201);
      expect(ok.body.result.termAmount).toBe("100.00"); // 5% of 2000.00
      const same = await call("POST", base("orders"), orderBody({ terms: [{ termId: W.tFixed, calcType: "PERCENT", rate: 5 }] }));
      expect(same.status, JSON.stringify(same.body)).toBe(201);
      for (const bad of [{ rate: 6 }, { calcType: "AMOUNT", inputAmount: 100 }, { isOverridden: true, overrideAmount: 90 }]) {
        const r = await call("POST", base("orders"), orderBody({ terms: [{ termId: W.tFixed, ...bad }] }));
        expect(r.status, JSON.stringify(bad)).toBe(409);
        expect(r.body.error ?? r.body.message ?? JSON.stringify(r.body)).toMatch(/fixed by its master/);
      }
    });

    it("lookups tell the screen which terms are editable", async () => {
      const r = await call("GET", `/api/purchase/lookups?${qs()}`);
      const byId = new Map<number, any>(r.body.terms.map((t: any) => [t.id, t]));
      expect(byId.get(W.tFixed).isEditable).toBe(false);
      expect(byId.get(W.tVat).isEditable).toBe(true);
    });

    it("a draft can be edited with PUT: lines and terms are replaced, totals recomputed, company and branch stay", async () => {
      const o = await mkOrder({ terms: standardTerms() }, false);
      const r = await call("PUT", `${base("orders")}/${o.id}?${qs()}`, { orderDate: "2025-10-02", vendorGLId: W.vendor, lines: [{ productId: W.oil, qty: 1, rate: 50 }], terms: [] });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.result).toMatchObject({ id: o.id, orderNumber: o.orderNumber, basicAmount: "50.00", totalAmount: "50.00" });
      expect(r.body.document.lines).toHaveLength(1);
      expect(r.body.document.terms).toEqual([]);
      expect(r.body.document).toMatchObject({ orderDate: "2025-10-02", branchId: W.br, companyId: W.co });
      // a body that names another branch does not move the order
      const moved = await call("PUT", `${base("orders")}/${o.id}?${qs()}`, { branchId: W.br2, companyId: otherCompanyId, orderDate: "2025-10-02", vendorGLId: W.vendor, lines: [{ productId: W.oil, qty: 1, rate: 50 }] });
      expect(moved.status).toBe(200);
      expect(moved.body.document).toMatchObject({ branchId: W.br, companyId: W.co });
    });

    it("approve, then it is frozen: PUT and DELETE are refused (409), close and cancel follow the status rules", async () => {
      const o = await mkOrder();
      const a = await get("orders", o.id);
      expect(a.body.status).toBe("APPROVED");
      expect((await call("PUT", `${base("orders")}/${o.id}?${qs()}`, orderBody())).status).toBe(409);
      const d = await del("orders", o.id);
      expect(d.status).toBe(409);
      expect(d.body.message).toMatch(/only a DRAFT can be deleted/);
      expect((await act("orders", o.id, "approve")).status).toBe(409);
      const cl = await act("orders", o.id, "close");
      expect(cl.status).toBe(200);
      expect(cl.body).toMatchObject({ result: { id: o.id, status: "CLOSED" }, document: { status: "CLOSED" } });
      expect((await act("orders", o.id, "cancel")).status).toBe(409);
      const o2 = await mkOrder({}, false);
      const ca = await act("orders", o2.id, "cancel");
      expect(ca.body.document.status).toBe("CANCELLED");
    });

    it("delete removes a draft with its lines and terms; afterwards it is gone (404)", async () => {
      const o = await mkOrder({ terms: standardTerms() }, false);
      const d = await del("orders", o.id);
      expect(d.status).toBe(200);
      expect(d.body.result).toEqual({ id: o.id, deleted: true });
      expect((await get("orders", o.id)).status).toBe(404);
      const left = await rowsOf(sql`select (select count(*) from "PurchaseOrderLine" where "purchaseOrderId" = ${o.id})::int as l, (select count(*) from "PurchaseDocumentTerm" where "documentType" = 'PURCHASE_ORDER' and "documentId" = ${o.id})::int as t`);
      expect(left[0]).toEqual({ l: 0, t: 0 });
    });

    it("service refusals come through with their status and message (an order needs a line; a fiscal year must cover the date)", async () => {
      const none = await call("POST", base("orders"), orderBody({ lines: [] }));
      expect(none.status).toBe(400);
      expect(none.body.message).toMatch(/at least one line/);
      const outside = await call("POST", base("orders"), orderBody({ orderDate: "2030-01-01" }));
      expect(outside.status).toBe(400);
      expect(outside.body.message).toMatch(/No fiscal year covers this date/);
    });

    it("list: filters by status, vendor, branch and search; reports the total; newest first", async () => {
      const a = await mkOrder({ vendorGLId: W.vendor2, vendorRefNo: `QT-${tag}`, orderDate: "2025-11-01" }, false);
      const b = await mkOrder({ branchId: W.br2, orderDate: "2025-11-02" }, true);
      const all = (await list("orders")).body;
      expect(all.total).toBe(all.rows.length);
      expect(all.rows.map((r: any) => r.id)).toEqual(expect.arrayContaining([a.id, b.id]));
      const dates = all.rows.map((r: any) => r.orderDate);
      expect(dates).toEqual([...dates].sort().reverse());
      expect((await list("orders", `&vendorGLId=${W.vendor2}`)).body.rows.map((r: any) => r.id)).toEqual([a.id]);
      expect((await list("orders", `&branchId=${W.br2}`)).body.rows.map((r: any) => r.id)).toEqual([b.id]);
      expect((await list("orders", `&search=QT-${tag}`)).body.rows.map((r: any) => r.id)).toEqual([a.id]);
      expect((await list("orders", `&search=${c("VENDB")}`)).body.rows.map((r: any) => r.id)).toEqual([a.id]);
      expect((await list("orders", `&status=DRAFT&vendorGLId=${W.vendor2}`)).body.rows).toHaveLength(1);
      expect((await list("orders", `&status=APPROVED&vendorGLId=${W.vendor2}`)).body.rows).toHaveLength(0);
      expect((await list("orders", "&status=NOPE")).status).toBe(400);
      // % and _ in a search are plain characters, not wildcards
      expect((await list("orders", "&search=%25")).body.rows).toHaveLength(0);
      expect((await list("orders", "&limit=1")).body.rows).toHaveLength(1);
      expect((await list("orders", "&limit=1")).body.total).toBe(all.total);
    });
  });

  // =====================================================================================================================
  describe("purchase challan", () => {
    it("receipt against an approved order: takes the order line's rate, confirm locks it, progress shows on the order", async () => {
      const o = await mkOrder({ terms: standardTerms() });
      const od = (await get("orders", o.id)).body;
      const r = await call("POST", base("challans"), challanBody({
        purchaseOrderId: o.id, vendorChallanNo: `VC-${tag}`, transporterName: "Truck Co",
        lines: [{ productId: W.rice, qty: 6, purchaseOrderLineId: od.lines[0].id, locationId: W.loc }],
      }));
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      const d = r.body.document;
      expect(d).toMatchObject({ isConfirmed: false, purchaseOrderId: o.id, orderNumber: o.orderNumber, orderStatus: "APPROVED", vendorChallanNo: `VC-${tag}`, transporterName: "Truck Co" });
      expect(d.lines[0]).toMatchObject({ purchaseOrderLineId: od.lines[0].id, orderLineNumber: 1, rate: "100.000000", basicAmount: "600.00", locationCode: c("LOC").slice(0, 10), billed: "0.000000", pendingToBill: "6.000000" });
      // not counted until it is confirmed
      expect((await get("orders", o.id)).body.lines[0].received).toBe("0.000000");
      const cf = await act("challans", d.id, "confirm");
      expect(cf.status, JSON.stringify(cf.body)).toBe(200);
      expect(cf.body).toMatchObject({ result: { id: d.id, isConfirmed: true }, document: { isConfirmed: true } });
      const after = (await get("orders", o.id)).body;
      expect(after.lines[0]).toMatchObject({ received: "6.000000", pendingToReceive: "4.000000" });
      expect(after.challans.map((x: any) => x.id)).toEqual([d.id]);
      expect((await act("challans", d.id, "confirm")).status).toBe(409);
    });

    it("a confirmed challan is frozen; a draft can be edited and deleted", async () => {
      const ch = await mkChallan();
      expect((await call("PUT", `${base("challans")}/${ch.id}?${qs()}`, challanBody())).status).toBe(409);
      const d = await del("challans", ch.id);
      expect(d.status).toBe(409);
      expect(d.body.message).toMatch(/confirmed challan cannot be deleted/);
      const draft = await mkChallan({}, false);
      const e = await call("PUT", `${base("challans")}/${draft.id}?${qs()}`, challanBody({ challanDate: "2025-10-11", lines: [{ productId: W.oil, qty: 3 }] }));
      expect(e.status, JSON.stringify(e.body)).toBe(200);
      expect(e.body.document).toMatchObject({ challanDate: "2025-10-11", challanNumber: draft.challanNumber });
      expect(e.body.document.lines).toHaveLength(1);
      expect((await del("challans", draft.id)).status).toBe(200);
      expect((await get("challans", draft.id)).status).toBe(404);
    });

    it("receiving more than ordered is refused when confirming (409 with the pending quantity)", async () => {
      const o = await mkOrder();
      const od = (await get("orders", o.id)).body;
      const ch = await mkChallan({ purchaseOrderId: o.id, lines: [{ productId: W.rice, qty: 11, purchaseOrderLineId: od.lines[0].id }] }, false);
      const cf = await act("challans", ch.id, "confirm");
      expect(cf.status).toBe(409);
      expect(cf.body.message).toMatch(/would exceed the ordered 10/);
    });

    it("batch and expiry are required on confirm for a tracked product", async () => {
      const ch = await mkChallan({ lines: [{ productId: W.med, qty: 2 }] }, false);
      const cf = await act("challans", ch.id, "confirm");
      expect(cf.status).toBe(409);
      expect(cf.body.message).toMatch(/batch/i);
      const ok = await call("PUT", `${base("challans")}/${ch.id}?${qs()}`, challanBody({ lines: [{ productId: W.med, qty: 2, batchNo: "B1", manufactureDate: "2025-09-01", expiryDate: "2027-09-01" }] }));
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      expect(ok.body.document.lines[0]).toMatchObject({ batchNo: "B1", manufactureDate: "2025-09-01", expiryDate: "2027-09-01" });
      expect((await act("challans", ch.id, "confirm")).status).toBe(200);
    });

    it("list: status filter DRAFT / CONFIRMED, order number shown, totals per challan", async () => {
      const o = await mkOrder();
      const od = (await get("orders", o.id)).body;
      const conf = await mkChallan({ purchaseOrderId: o.id, vendorGLId: W.vendor, lines: [{ productId: W.oil, qty: 2, purchaseOrderLineId: od.lines[1].id }] });
      const draft = await mkChallan({}, false);
      const ids = (s: string) => ((list("challans", s) as any) as Promise<Res>).then((r) => r.body.rows.map((x: any) => x.id));
      expect(await ids("&status=CONFIRMED")).toContain(conf.id);
      expect(await ids("&status=CONFIRMED")).not.toContain(draft.id);
      expect(await ids("&status=DRAFT")).toContain(draft.id);
      const row = (await list("challans", `&search=${o.orderNumber}`)).body.rows.find((x: any) => x.id === conf.id);
      expect(row).toMatchObject({ orderNumber: o.orderNumber, isConfirmed: true, totalQty: "2.000000", totalAmount: "400.00" });
      expect((await list("challans", "&status=MAYBE")).status).toBe(400);
    });
  });

  // =====================================================================================================================
  describe("purchase bill", () => {
    it("order -> challan -> bill: from-challan fills a bill, save prices it, post writes a balanced voucher, reverse undoes it", async () => {
      const o = await mkOrder();
      const od = (await get("orders", o.id)).body;
      const ch = await mkChallan({ purchaseOrderId: o.id, lines: [{ productId: W.rice, qty: 10, purchaseOrderLineId: od.lines[0].id }, { productId: W.oil, qty: 5, purchaseOrderLineId: od.lines[1].id }] });

      const start = await call("GET", `${base("bills")}/from-challan/${ch.id}?${qs()}`);
      expect(start.status, JSON.stringify(start.body)).toBe(200);
      expect(start.body).toMatchObject({ companyId: W.co, branchId: W.br, vendorGLId: W.vendor, purchaseChallanId: ch.id, purchaseOrderId: o.id });
      expect(start.body.lines.map((l: any) => [l.productId, l.qty, l.rate])).toEqual([[W.rice, "10.000000", "100.000000"], [W.oil, "5.000000", "200.000000"]]);

      const saved = await call("POST", base("bills"), { ...start.body, invoiceDate: "2025-10-14", vendorInvoiceNo: `INV-${tag}`, dueDays: 30, terms: standardTerms() });
      expect(saved.status, JSON.stringify(saved.body)).toBe(201);
      expect(saved.body.result).toMatchObject({ invoiceNumber: "0001", basicAmount: "2000.00", termAmount: "147.00", totalAmount: "2147.00" });
      const draft = saved.body.document;
      expect(draft).toMatchObject({ state: "DRAFT", isPosted: false, dueDate: "2025-11-13", challanNumber: ch.challanNumber, orderNumber: o.orderNumber, journalVoucher: null, importDetail: null });
      expect(draft.lines[0]).toMatchObject({ challanLineNumber: 1, orderLineNumber: 1 });

      const posted = await act("bills", draft.id, "post");
      expect(posted.status, JSON.stringify(posted.body)).toBe(200);
      // Dr: purchases 2000 + freight 100 + VAT 247; Cr: discount 200 + vendor 2147  ->  both sides 2347
      expect(posted.body.result).toMatchObject({ isPosted: true, totalAmount: "2147.00", debit: "2347.00", credit: "2347.00" });
      const pd = posted.body.document;
      expect(pd).toMatchObject({ state: "POSTED", isPosted: true });
      expect(pd.journalVoucher.id).toBe(posted.body.result.journalVoucherId);
      expect(pd.journalVoucher.voucherNumber).toMatch(/^PB-2082\/83-0001$/);
      const v = await voucherOf(pd.journalVoucher.id);
      expect(v.dr).toBe("2347.00");
      expect(v.cr).toBe("2347.00");
      expect(v.rows.some((r: any) => r.gl === W.vendor && Number(r.credit) === 2147)).toBe(true);
      // freight 100 was spread over the lines by value for stock valuation
      expect(pd.lines.map((l: any) => n2(l.allocatedTermAmount))).toEqual(["50.00", "50.00"]);

      // the order and challan now show the quantity as billed
      expect((await get("orders", o.id)).body.lines.map((l: any) => l.billed)).toEqual(["10.000000", "5.000000"]);
      expect((await get("challans", ch.id)).body.bills.map((b: any) => b.id)).toEqual([draft.id]);

      // posted: frozen, cannot be posted twice, cannot be deleted
      expect((await call("PUT", `${base("bills")}/${draft.id}?${qs()}`, billBody())).status).toBe(409);
      expect((await act("bills", draft.id, "post")).status).toBe(409);
      const dd = await del("bills", draft.id);
      expect(dd.status).toBe(409);
      expect(dd.body.message).toMatch(/Reverse it instead/);

      const rev = await act("bills", draft.id, "reverse", { date: "2025-10-20", reason: "wrong vendor" });
      expect(rev.status, JSON.stringify(rev.body)).toBe(200);
      expect(rev.body.document).toMatchObject({ state: "REVERSED", reversedBy: { id: rev.body.result.reversalBillId } });
      const rb = (await get("bills", rev.body.result.reversalBillId)).body;
      expect(rb).toMatchObject({ state: "REVERSAL", isPosted: true, reversalOf: { id: draft.id }, totalAmount: "2147.00" });
      const rv = await voucherOf(rb.journalVoucher.id);
      expect([rv.dr, rv.cr]).toEqual(["2347.00", "2347.00"]);
      expect((await act("bills", draft.id, "reverse")).status).toBe(409);
      // reversing frees the quantity again
      expect((await get("orders", o.id)).body.lines.map((l: any) => l.billed)).toEqual(["0.000000", "0.000000"]);
    });

    it("a draft bill can be edited and deleted; deleting releases what it reserved", async () => {
      const o = await mkOrder();
      const od = (await get("orders", o.id)).body;
      const first = await mkBill({ purchaseOrderId: o.id, lines: [{ productId: W.rice, qty: 10, rate: 100, purchaseOrderLineId: od.lines[0].id }] });
      expect((await get("orders", o.id)).body.lines[0].billed).toBe("10.000000");
      // a second bill for the same quantity is refused while the first draft stands
      const dup = await call("POST", base("bills"), billBody({ purchaseOrderId: o.id, lines: [{ productId: W.rice, qty: 1, rate: 100, purchaseOrderLineId: od.lines[0].id }] }));
      expect(dup.status).toBe(409);
      expect(dup.body.message).toMatch(/would exceed/);
      const e = await call("PUT", `${base("bills")}/${first.id}?${qs()}`, billBody({ purchaseOrderId: o.id, dueDays: 7, lines: [{ productId: W.rice, qty: 4, rate: 100, purchaseOrderLineId: od.lines[0].id }] }));
      expect(e.status, JSON.stringify(e.body)).toBe(200);
      expect(e.body.document).toMatchObject({ dueDays: 7, dueDate: "2025-10-21", invoiceNumber: first.invoiceNumber, basicAmount: "400.00" });
      expect((await del("bills", first.id)).status).toBe(200);
      expect((await get("bills", first.id)).status).toBe(404);
      expect((await get("orders", o.id)).body.lines[0].billed).toBe("0.000000");
    });

    it("an import bill carries its import detail and cannot be posted without a customs declaration number", async () => {
      const local = await call("POST", base("bills"), billBody({ importDetail: { customsDeclarationNo: "X" } }));
      expect(local.status).toBe(400);
      expect(local.body.message).toMatch(/IMPORT invoice/);
      const b = await mkBill({ invoiceType: "IMPORT", purchaseType: "GOODS_PURCHASE_CAPITAL", lines: [{ productId: W.consult, qty: 1, rate: 100 }], importDetail: { customsOffice: "Birgunj", transportMode: "ROAD", countryOfOrigin: "India" } });
      const d = (await get("bills", b.id)).body;
      expect(d).toMatchObject({ invoiceType: "IMPORT", purchaseType: "GOODS_PURCHASE_CAPITAL" });
      expect(d.importDetail).toMatchObject({ customsOffice: "Birgunj", transportMode: "ROAD", countryOfOrigin: "India", customsDeclarationNo: null });
      const no = await act("bills", b.id, "post");
      expect(no.status).toBe(409);
      expect(no.body.message).toMatch(/customs declaration number/);
      const fix = await call("PUT", `${base("bills")}/${b.id}?${qs()}`, billBody({ invoiceType: "IMPORT", importDetail: { customsDeclarationNo: "CD-1", customsDeclarationDate: "2025-10-12", transportMode: "AIR" } }));
      expect(fix.status, JSON.stringify(fix.body)).toBe(200);
      expect(fix.body.document.importDetail).toMatchObject({ customsDeclarationNo: "CD-1", customsDeclarationDate: "2025-10-12", transportMode: "AIR" });
      expect((await act("bills", b.id, "post")).status).toBe(200);
    });

    it("an additional bill can no longer be entered: create and edit answer 400 naming mainBillId, nothing is stored", async () => {
      const main = await mkBill();
      expect((await act("bills", main.id, "post")).status).toBe(200);
      const body = { companyId: W.co, branchId: W.br, invoiceDate: "2025-10-20", vendorGLId: W.vendor, mainBillId: main.id, lines: [], terms: [{ termId: W.tDuty, inputAmount: 150 }] };
      const add = await call("POST", base("bills"), body);
      expect(add.status).toBe(400);
      expect(add.body.field).toBe("mainBillId");
      expect(add.body.message).toMatch(/cost assessment/);
      const draft = await mkBill();
      const edit = await call("PUT", `${base("bills")}/${draft.id}?${qs()}`, billBody({ mainBillId: main.id }));
      expect(edit.status).toBe(400);
      expect(edit.body.field).toBe("mainBillId");
      const rows = await rowsOf(sql`select count(*)::int as n from "PurchaseBill" where "companyId" = ${W.co} and "mainBillId" is not null`);
      expect(rows[0].n).toBe(0);
      // a null mainBillId (what the screen sends) is just an ordinary bill
      expect((await call("POST", base("bills"), billBody({ mainBillId: null }))).status).toBe(201);
    });

    it("the cost treatment of a bill is returned, so editing and saving again keeps it", async () => {
      const b = await mkBill({ importCostTreatment: "LANDED_ONLY" });
      expect((await get("bills", b.id)).body.importCostTreatment).toBe("LANDED_ONLY");
      const again = await call("PUT", `${base("bills")}/${b.id}?${qs()}`, billBody({ importCostTreatment: (await get("bills", b.id)).body.importCostTreatment }));
      expect(again.status, JSON.stringify(again.body)).toBe(200);
      expect(again.body.document.importCostTreatment).toBe("LANDED_ONLY");
      expect((await get("bills", (await mkBill()).id)).body.importCostTreatment).toBe("CIF");
    });

    it("vendor invoice number: unique per vendor ledger AND sub-ledger; a reversed bill's number can be used again", async () => {
      const no = `VI-${tag}`;
      const sub2 = await ins("SubLedger", { code: c("S2"), name: "Second vendor sub", generalLedgerId: W.vendor, updatedAt: NOW });
      await mkBill({ vendorInvoiceNo: no, subLedgerId: W.sub });
      // another supplier under the same ledger may use the same number
      expect((await call("POST", base("bills"), billBody({ vendorInvoiceNo: no, subLedgerId: sub2 }))).status).toBe(201);
      // the same supplier may not
      const dup = await call("POST", base("bills"), billBody({ vendorInvoiceNo: no, subLedgerId: W.sub }));
      expect(dup.status).toBe(409);
      expect(dup.body.field).toBe("vendorInvoiceNo");
      expect(dup.body.message).toMatch(/already/i);
      // editing a bill and keeping its own number is fine
      const mine = await mkBill({ vendorInvoiceNo: `${no}-B`, subLedgerId: W.sub });
      expect((await call("PUT", `${base("bills")}/${mine.id}?${qs()}`, billBody({ vendorInvoiceNo: `${no}-B`, subLedgerId: W.sub }))).status).toBe(200);
      // after the bill is posted and reversed, the vendor's invoice can be keyed in again, correctly
      const wrong = await mkBill({ vendorInvoiceNo: `${no}-R` });
      expect((await act("bills", wrong.id, "post")).status).toBe(200);
      const live = await call("POST", base("bills"), billBody({ vendorInvoiceNo: `${no}-R` }));
      expect(live.status).toBe(409);
      expect((await act("bills", wrong.id, "reverse", { reason: "wrong amount", date: "2025-10-20" })).status).toBe(200);
      const fixed = await call("POST", base("bills"), billBody({ vendorInvoiceNo: `${no}-R` }));
      expect(fixed.status, JSON.stringify(fixed.body)).toBe(201);
    });

    it("text longer than the database allows is a 400 naming the field, never a 500", async () => {
      const long = "X".repeat(31);
      const a = await call("POST", base("bills"), billBody({ vendorInvoiceNo: long }));
      expect(a.status).toBe(400);
      expect(a.body.field).toBe("vendorInvoiceNo");
      for (const key of ["customsDeclarationNo", "lcNo", "blAwbNo", "vehicleNo", "lrNo", "importPermitNo"]) {
        const r = await call("POST", base("bills"), billBody({ invoiceType: "IMPORT", importDetail: { [key]: long } }));
        expect(r.status, key).toBe(400);
        expect(r.body.field, key).toBe("importDetail");
        expect(r.body.message, key).toMatch(/30 characters/);
      }
      expect((await call("POST", base("bills"), billBody({ invoiceType: "IMPORT", importDetail: { customsOffice: "Y".repeat(101) } }))).status).toBe(400);
      expect((await call("POST", base("bills"), billBody({ vendorInvoiceNo: "X".repeat(30) }))).status).toBe(201);
    });

    it("a customs declaration number can be on one live bill only; a reversed bill frees it", async () => {
      const cd = `CD-${tag}`;
      const imp = (no: string) => billBody({ invoiceType: "IMPORT", importDetail: { customsDeclarationNo: no, customsDeclarationDate: "2025-10-12" } });
      const first = await call("POST", base("bills"), imp(cd));
      expect(first.status, JSON.stringify(first.body)).toBe(201);
      const dup = await call("POST", base("bills"), imp(cd));
      expect(dup.status).toBe(409);
      expect(dup.body.field).toBe("importDetail");
      expect(dup.body.message).toMatch(new RegExp(cd));
      // the bill's own number on edit is fine
      expect((await call("PUT", `${base("bills")}/${first.body.result.id}?${qs()}`, imp(cd))).status).toBe(200);
      // post and reverse the first: the declaration can be used again
      expect((await act("bills", first.body.result.id, "post")).status).toBe(200);
      expect((await call("POST", base("bills"), imp(cd))).status).toBe(409);
      expect((await act("bills", first.body.result.id, "reverse", { reason: "re-enter", date: "2025-10-20" })).status).toBe(200);
      expect((await call("POST", base("bills"), imp(cd))).status).toBe(201);
    });

    it("moving a draft into another fiscal year gives it that year's next number", async () => {
      await ins("FiscalYear", { companyId: W.co, code: "2083/84", startDate: "2026-07-17", endDate: "2027-07-16", isCurrent: false, updatedAt: NOW });
      const a = await mkBill();
      const b = await mkBill();
      const before = (await get("bills", b.id)).body;
      expect(before.fiscalYear).toBe("2082/83");
      const moved = await call("PUT", `${base("bills")}/${b.id}?${qs()}`, billBody({ invoiceDate: "2026-08-01" }));
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      expect(moved.body.document.fiscalYear).toBe("2083/84");
      expect(moved.body.document.invoiceNumber).toBe("0001");
      // an edit that stays in the year keeps its number
      const same = await call("PUT", `${base("bills")}/${a.id}?${qs()}`, billBody({ invoiceDate: "2025-10-20" }));
      expect(same.body.document.invoiceNumber).toBe(a.invoiceNumber);
    });

    it("list: state filter DRAFT / POSTED / REVERSED / REVERSAL, flags for additional bills, search by vendor invoice number", async () => {
      const draft = await mkBill({ vendorInvoiceNo: `V-D-${tag}` });
      const posted = await mkBill({ vendorInvoiceNo: `V-P-${tag}` });
      await act("bills", posted.id, "post");
      const reversedBill = await mkBill({ vendorInvoiceNo: `V-R-${tag}` });
      await act("bills", reversedBill.id, "post");
      const rv = (await act("bills", reversedBill.id, "reverse", { date: "2025-10-20" })).body.result.reversalBillId as number;
      const ids = async (s: string) => (await list("bills", s)).body.rows.map((r: any) => r.id);
      expect(await ids("&status=DRAFT")).toContain(draft.id);
      expect(await ids("&status=DRAFT")).not.toContain(posted.id);
      expect(await ids("&status=POSTED")).toContain(posted.id);
      expect(await ids("&status=POSTED")).not.toContain(reversedBill.id);
      expect(await ids("&status=REVERSED")).toEqual(expect.arrayContaining([reversedBill.id]));
      expect(await ids("&status=REVERSED")).not.toContain(rv);
      expect(await ids("&status=REVERSAL")).toContain(rv);
      expect(await ids(`&search=V-P-${tag}`)).toEqual([posted.id]);
      const row = (await list("bills", `&search=V-R-${tag}`)).body.rows[0];
      expect(row).toMatchObject({ id: reversedBill.id, state: "REVERSED", isAdditional: false, vendorCode: c("VEND"), vendorInvoiceNo: `V-R-${tag}` });
      expect((await list("bills", "&status=GONE")).status).toBe(400);
    });

    it("posting a bill whose product has no purchase ledger is a 409 with the product named, and nothing is posted", async () => {
      const id = await ins("Product", { companyId: W.co, code: c("noGL").slice(0, 10), description: "No ledger", type: "STOCK", productSubGroupId: (await rowsOf(sql`select id from "ProductSubGroup" order by id desc limit 1`))[0].id, updatedAt: NOW });
      const grp = (await rowsOf(sql`select "productSubGroupId" as g from "Product" where id = ${W.rice}`))[0].g;
      await db.execute(sql`update "Product" set "productSubGroupId" = ${grp} where id = ${id}`);
      await ins("StockDetail", { productId: id, baseUnitId: W.pcs, updatedAt: NOW });
      const b = await mkBill({ lines: [{ productId: id, qty: 1, rate: 10 }] });
      const p = await act("bills", b.id, "post");
      expect(p.status).toBe(409);
      expect(p.body.message).toMatch(/no purchase ledger/);
      expect((await get("bills", b.id)).body.state).toBe("DRAFT");
    });
  });

  // =====================================================================================================================
  describe("input checks and company scoping", () => {
    it("wrong types are a 400 that names the field, never a 500", async () => {
      const bad = async (body: any, field: string | RegExp) => {
        const r = await call("POST", base("orders"), body);
        expect(r.status, JSON.stringify(r.body)).toBe(400);
        if (typeof field === "string") expect(r.body.field ?? "", JSON.stringify(r.body)).toBe(field);
        else expect(r.body.message).toMatch(field);
      };
      await bad(orderBody({ lines: "nope" }), "lines");
      await bad(orderBody({ lines: [null] }), /Line 1 must be an object/);
      await bad(orderBody({ lines: [{ productId: "abc", qty: 1 }] }), "productId");
      await bad(orderBody({ lines: [{ productId: W.rice, qty: { a: 1 } }] }), "qty");
      await bad(orderBody({ lines: [{ productId: W.rice, qty: 1, unitId: 1.5 }] }), "unitId");
      await bad(orderBody({ vendorGLId: "x" }), "vendorGLId");
      await bad(orderBody({ remarks: 12 }), "remarks");
      await bad(orderBody({ terms: [{ termId: W.tVat, calcType: "SOMETIMES" }] }), "calcType");
      await bad(orderBody({ terms: {} }), "terms");
      await bad(orderBody({ branchId: undefined }), "branchId");
      await bad(orderBody({ companyId: undefined }), "companyId");
      await bad(orderBody({ lines: Array.from({ length: 501 }, () => ({ productId: W.rice, qty: 1 })) }), "lines");
      const badBill = await call("POST", base("bills"), billBody({ invoiceType: "SEA" }));
      expect(badBill.status).toBe(400);
      expect(badBill.body.field).toBe("invoiceType");
      const badImp = await call("POST", base("bills"), billBody({ invoiceType: "IMPORT", importDetail: { transportMode: "SHIP" } }));
      expect(badImp.status).toBe(400);
      expect(badImp.body.field).toBe("transportMode");
      expect((await call("GET", `${base("orders")}/abc?${qs()}`)).status).toBe(400);
      expect((await call("GET", `${base("orders")}/0?${qs()}`)).status).toBe(400);
      expect((await call("GET", `${base("bills")}/from-challan/abc?${qs()}`)).status).toBe(400);
    });

    it("the acting user must be a real active user; none is allowed (recorded as nobody)", async () => {
      const ghost = await call("POST", base("orders"), orderBody({ userId: 999999 }));
      expect(ghost.status).toBe(400);
      expect(ghost.body.field).toBe("userId");
      const ok = await call("POST", base("orders"), orderBody({ userId: seededUserId }));
      expect(ok.status, JSON.stringify(ok.body)).toBe(201);
      const [row] = await rowsOf(sql`select "createdBy" from "PurchaseOrder" where id = ${ok.body.result.id}`);
      expect(row.createdBy).toBe(seededUserId);
      const anon = await call("POST", base("orders"), orderBody());
      const [row2] = await rowsOf(sql`select "createdBy" from "PurchaseOrder" where id = ${anon.body.result.id}`);
      expect(row2.createdBy).toBeNull();
      const approve = await act("orders", ok.body.result.id, "approve", { userId: seededUserId });
      expect(approve.status).toBe(200);
      const [row3] = await rowsOf(sql`select "approvedBy" from "PurchaseOrder" where id = ${ok.body.result.id}`);
      expect(row3.approvedBy).toBe(seededUserId);
    });

    it("a document of another company is 'not found' on every route; nothing of it can be read, changed, acted on or deleted", async () => {
      const o = await mkOrder({}, false);
      const ch = await mkChallan({}, false);
      const b = await mkBill();
      const other = otherCompanyId;
      for (const [kind, id] of [["orders", o.id], ["challans", ch.id], ["bills", b.id]] as const) {
        expect((await get(kind, id, other)).status, `GET ${kind}`).toBe(404);
        expect((await call("PUT", `${base(kind)}/${id}?companyId=${other}`, kind === "orders" ? orderBody() : kind === "challans" ? challanBody() : billBody())).status, `PUT ${kind}`).toBe(404);
        expect((await del(kind, id, other)).status, `DELETE ${kind}`).toBe(404);
      }
      expect((await act("orders", o.id, "approve", {}, other)).status).toBe(404);
      expect((await act("orders", o.id, "cancel", {}, other)).status).toBe(404);
      expect((await act("challans", ch.id, "confirm", {}, other)).status).toBe(404);
      expect((await act("bills", b.id, "post", {}, other)).status).toBe(404);
      expect((await act("bills", b.id, "reverse", {}, other)).status).toBe(404);
      expect((await call("GET", `${base("bills")}/from-challan/${ch.id}?companyId=${other}`)).status).toBe(404);
      // still untouched in the owning company
      expect((await get("orders", o.id)).body.status).toBe("DRAFT");
      expect((await get("challans", ch.id)).body.isConfirmed).toBe(false);
      expect((await get("bills", b.id)).body.state).toBe("DRAFT");
      // and the other company's lists do not show them
      for (const kind of ["orders", "challans", "bills"]) expect((await list(kind, "", other)).body.rows.some((r: any) => [o.id, ch.id, b.id].includes(r.id) && true && r.vendorGLId === W.vendor)).toBe(false);
    });

    it("a document cannot be created with a ledger, product or term of another company (refused by the service, not stored)", async () => {
      const otherVendor = (await call("GET", `/api/purchase/lookups?companyId=${otherCompanyId}`)).body.vendors[0].id;
      const r = await call("POST", base("orders"), orderBody({ vendorGLId: otherVendor }));
      expect(r.status).toBe(404);
      expect(r.body.message).toMatch(/Vendor ledger not found in this company/);
      const otherProduct = (await call("GET", `/api/purchase/lookups?companyId=${otherCompanyId}`)).body.products[0].id;
      const p = await call("POST", base("orders"), orderBody({ lines: [{ productId: otherProduct, qty: 1, rate: 1 }] }));
      expect(p.status).toBe(400);
      expect(p.body.message).toMatch(/product not found in this company/);
    });
  });

  // =====================================================================================================================
  describe("rounding term on a bill", () => {
    it("a rounding term brings the bill to a whole rupee by itself and posts as a credit or a debit by the result", async () => {
      // 1000.30 + 13% VAT (130.04) = 1130.34: Round Off takes 0.34 off (a credit). 1000.50 + 130.07 = 1130.57: it adds 0.43 (a debit).
      const cases = [{ rate: 1000.3, nature: "DEDUCTIVE", amount: "0.34", total: "1130.00" }, { rate: 1000.5, nature: "ADDITIVE", amount: "0.43", total: "1131.00" }];
      for (const [i, k] of cases.entries()) {
        const saved = await call("POST", base("bills"), billBody({ lines: [{ productId: W.rice, qty: 1, rate: k.rate }], vendorInvoiceNo: `RND-${i}-${tag}`, terms: [{ termId: W.tVat }, { termId: W.tRound }] }));
        expect(saved.status, JSON.stringify(saved.body)).toBe(201);
        expect(saved.body.result.totalAmount).toBe(k.total);
        const round = saved.body.document.terms.find((t: any) => t.termCode === c("ROUND"));
        expect(round).toMatchObject({ nature: k.nature });
        expect(n2(round.finalAmount)).toBe(k.amount);
        const posted = await act("bills", saved.body.result.id, "post");
        expect(posted.status, JSON.stringify(posted.body)).toBe(200);
        const v = await voucherOf(posted.body.document.journalVoucher.id);
        expect(v.dr).toBe(v.cr);
        expect(v.rows.some((r: any) => r.gl === W.vendor && n2(r.credit) === k.total)).toBe(true);
        const line = v.rows.find((r: any) => r.gl === W.discount); // the Round Off ledger
        expect(k.nature === "ADDITIVE" ? n2(line.debit) : n2(line.credit)).toBe(k.amount);
      }
    });

    it("a rounding term is applied after every other term, even one with a later sequence", async () => {
      const r = await call("POST", base("bills"), billBody({ vendorInvoiceNo: `RLT-${tag}`, lines: [{ productId: W.rice, qty: 1, rate: 1000.3 }], terms: [{ termId: W.tRound }, { termId: W.tLate, inputAmount: 5.25 }] }));
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body.result.totalAmount).toBe("1006.00"); // 1000.30 + 5.25 = 1005.55: rounding adds 0.45 last
      const round = r.body.document.terms.find((t: any) => t.termCode === c("ROUND"));
      expect(round).toMatchObject({ nature: "ADDITIVE" });
      expect(n2(round.finalAmount)).toBe("0.45");
    });

    it("the rounding method on the master decides whether the bill rounds up, down or to the nearest rupee", async () => {
      const master = (await call("GET", `/api/masters/purchase-terms?companyId=${W.co}`)).body.find((m: any) => m.id === W.tRound);
      const setMethod = async (roundingMethod: string) => {
        const r = await call("PUT", `/api/masters/purchase-terms/${W.tRound}?companyId=${W.co}`, { ...master, defaultValue: Number(master.defaultValue), roundingMethod });
        expect(r.status, JSON.stringify(r.body)).toBe(200);
      };
      try {
        // 1000.30 + 13% VAT (130.04) = 1130.34
        for (const [i, k] of [{ m: "UP", total: "1131.00", nature: "ADDITIVE", amount: "0.66" }, { m: "DOWN", total: "1130.00", nature: "DEDUCTIVE", amount: "0.34" }, { m: "NEAREST", total: "1130.00", nature: "DEDUCTIVE", amount: "0.34" }].entries()) {
          await setMethod(k.m);
          const r = await call("POST", base("bills"), billBody({ vendorInvoiceNo: `RMT-${i}-${tag}`, lines: [{ productId: W.rice, qty: 1, rate: 1000.3 }], terms: [{ termId: W.tVat }, { termId: W.tRound }] }));
          expect(r.status, JSON.stringify(r.body)).toBe(201);
          expect(r.body.result.totalAmount, k.m).toBe(k.total);
          const round = r.body.document.terms.find((t: any) => t.termCode === c("ROUND"));
          expect(round, k.m).toMatchObject({ nature: k.nature });
          expect(n2(round.finalAmount), k.m).toBe(k.amount);
        }
      } finally {
        await setMethod("NEAREST");
      }
    });

    it("an override sent for the rounding term is ignored: the total still comes to a whole rupee", async () => {
      const r = await call("POST", base("bills"), billBody({ vendorInvoiceNo: `ROV-${tag}`, lines: [{ productId: W.rice, qty: 1, rate: 1000.3 }], terms: [{ termId: W.tVat }, { termId: W.tRound, isOverridden: true, overrideAmount: 5 }] }));
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body.result.totalAmount).toBe("1130.00");
      const round = r.body.document.terms.find((t: any) => t.termCode === c("ROUND"));
      expect(n2(round.finalAmount)).toBe("0.34");
      expect(round.isOverridden).toBe(false);
    });
  });

  // =====================================================================================================================
  describe("bill rules found in the review", () => {
    it("two bills racing for the same challan line cannot both bill it in full", async () => {
      const ch = await mkChallan({ lines: [{ productId: W.rice, qty: 10 }] });
      const start = (await call("GET", `${base("bills")}/from-challan/${ch.id}?${qs()}`)).body;
      const race = (name: string) => call("POST", base("bills"), { ...start, invoiceDate: "2025-10-14", vendorInvoiceNo: `RACE-${name}-${tag}`, lines: start.lines.map((l: any) => ({ ...l, rate: 100 })) });
      const [a, b] = await Promise.all([race("A"), race("B")]);
      expect([a.status, b.status].sort(), JSON.stringify([a.body, b.body])).toEqual([201, 409]);
      expect(JSON.stringify([a.body, b.body])).toMatch(/would exceed the 10\.000000 received/);
    });

    it("a service bill cannot carry stock items", async () => {
      const r = await call("POST", base("bills"), billBody({ purchaseType: "SERVICE_PURCHASE_OTHERS", vendorInvoiceNo: `TYP-${tag}` }));
      expect(r.status).toBe(400);
      expect(r.body.message).toMatch(/stock product does not belong on a Service purchase \(others\) bill/);
      expect(r.body.field).toBe("purchaseType");
    });
  });
  it("register: item lines with terms that add up to each bill total", async () => {
    await mkBill({ terms: standardTerms() });
    const r = await call("GET", `${base("bills")}/register?${qs()}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const bills = (r.body.rows as any[]).filter((b) => b.lines.length);
    expect(bills.length).toBeGreaterThan(0);
    for (const b of bills) expect(n2(b.lines.reduce((a: number, l: any) => a + Number(l.net), 0))).toBe(b.totalAmount);
  });

  // =====================================================================================================================
  describe("fixed assets bought on a bill", () => {
    const ledger = async (code: string) => (await rowsOf(sql`select id from "GeneralLedger" where "companyId" = ${W.co} and code = ${c(code)}`))[0]?.id as number;
    const net = async (jvId: number) => {
      const out = new Map<number, number>();
      for (const r of (await voucherOf(jvId)).rows) out.set(r.gl, (out.get(r.gl) ?? 0) + Number(r.debit) - Number(r.credit));
      return out;
    };
    afterAll(async () => {
      await db.execute(sql`delete from "FixedAsset" where "companyId" = ${W.co}`);
      await db.execute(sql`delete from "FixedAssetDetail" where "productId" = ${W.laptop ?? 0}`);
      await db.execute(sql`delete from "ServiceDetail" where "productId" in (select id from "Product" where "companyId" = ${W.co})`);
    });

    it("capitalises the charges, registers units, protects the bill and returns what is left", async () => {
      const [base1] = await rowsOf(sql`select g."accountGroupId" as grp, g."accountSubGroupId" as sg from "GeneralLedger" g where g.id = ${W.purchase}`);
      for (const code of ["ASSET", "ACCDEP", "DEPEXP"]) await ins("GeneralLedger", { companyId: W.co, code: c(code), name: code, accountGroupId: base1.grp, accountSubGroupId: base1.sg, normalBalance: "DEBIT", updatedAt: NOW });
      const [asset, accumulated, expense] = [await ledger("ASSET"), await ledger("ACCDEP"), await ledger("DEPEXP")];
      const [sg] = await rowsOf(sql`select "productSubGroupId" as id from "Product" where id = ${W.rice}`);
      W.laptop = await ins("Product", { companyId: W.co, code: c("LAP").slice(0, 10), description: "Laptop", type: "FIXED_ASSET", productSubGroupId: sg.id, updatedAt: NOW });
      await ins("FixedAssetDetail", { productId: W.laptop, assetGLId: asset, accumulatedDeprGLId: accumulated, depreciationExpenseGLId: expense, updatedAt: NOW });

      const made = await mkBill({ purchaseType: "GOODS_PURCHASE_CAPITAL", vendorInvoiceNo: `FA-${tag}`, lines: [{ productId: W.laptop, unitId: W.pcs, qty: 4, rate: 1000 }], terms: [{ termId: W.tFreight, inputAmount: 200 }, { termId: W.tVat }] });
      const posted = await act("bills", made.id, "post");
      expect(posted.status, JSON.stringify(posted.body)).toBe(200);
      const gl = await net(posted.body.result.journalVoucherId);
      expect([gl.get(asset), gl.get(W.freight) ?? 0, gl.get(W.vat)]).toEqual([4200, 0, 546]);

      const looks = async () => (await call("GET", `/api/fixed-assets/lookups?${qs()}`)).body.billLines.find((l: any) => l.bill === made.invoiceNumber);
      const line = await looks();
      expect([line.units, line.amount, line.outside]).toEqual([4, "4200.00", "0.00"]);
      const register = (extra: Record<string, unknown>) => call("POST", "/api/fixed-assets", {
        companyId: W.co, branchId: W.br, name: "Laptop", pool: "B", acquiredDate: "2025-10-14", cost: "3150", method: "STRAIGHT_LINE", lifeMonths: 48,
        assetGLId: asset, accumulatedGLId: accumulated, expenseGLId: expense, purchaseBillLineId: line.id, ...extra,
      });
      expect((await register({ units: "5" })).status).toBe(400);
      const three = await register({ units: "3", split: true });
      expect(three.status, JSON.stringify(three.body)).toBe(201);
      expect(three.body.ids).toHaveLength(3);
      expect([(await looks()).units, (await looks()).amount]).toEqual([1, "1050.00"]);

      expect((await act("bills", made.id, "reverse", { date: "2025-10-20" })).body.message).toMatch(/Fixed Asset Register/);
      const [billLine] = await rowsOf(sql`select id from "PurchaseBillLine" where "purchaseBillId" = ${made.id}`);
      const back = (qty: number) => act("bills", made.id, "return", { returnDate: "2025-10-20", lines: [{ billLineId: billLine.id, qty }], acknowledge: true });
      expect((await back(2)).body.message).toMatch(/Fixed Asset Register/);
      const one = await back(1);
      expect([200, 201], JSON.stringify(one.body)).toContain(one.status);
      const returned = await net(one.body.result.journalVoucherId);
      expect([returned.get(asset), returned.get(W.freight) ?? 0, returned.get(W.vat)]).toEqual([-1050, 0, -136.5]);
      expect(await looks()).toBeUndefined();
    });

    it("posts a linked freight bill's cost to the asset ledger, and takes a returned unit's share back off", async () => {
      const [asset, service] = [await ledger("ASSET"), await (async () => {
        const [g] = await rowsOf(sql`select "accountGroupId" as grp, "accountSubGroupId" as sg from "GeneralLedger" where id = ${W.purchase}`);
        await ins("GeneralLedger", { companyId: W.co, code: c("CARRY"), name: "Carriage", accountGroupId: g.grp, accountSubGroupId: g.sg, normalBalance: "DEBIT", updatedAt: NOW });
        return ledger("CARRY");
      })()];
      const [sg] = await rowsOf(sql`select "productSubGroupId" as id from "Product" where id = ${W.rice}`);
      const carriage = await ins("Product", { companyId: W.co, code: c("CAR").slice(0, 10), description: "Carriage", type: "SERVICE", productSubGroupId: sg.id, updatedAt: NOW });
      await ins("ServiceDetail", { productId: carriage, purchaseGLId: service, salesGLId: service, updatedAt: NOW });

      const goods = await mkBill({ purchaseType: "GOODS_PURCHASE_CAPITAL", vendorInvoiceNo: `FB-${tag}`, lines: [{ productId: W.laptop, unitId: W.pcs, qty: 4, rate: 1000 }], terms: [{ termId: W.tVat }] });
      expect((await act("bills", goods.id, "post")).status).toBe(200);
      const freight = await mkBill({ purchaseType: "SERVICE_PURCHASE_OTHERS", vendorInvoiceNo: `FC-${tag}`, importCostForBillId: goods.id, lines: [{ productId: carriage, unitId: W.pcs, qty: 1, rate: 400 }], terms: [{ termId: W.tVat }] });
      const posted = await act("bills", freight.id, "post");
      expect(posted.status, JSON.stringify(posted.body)).toBe(200);
      const gl = await net(posted.body.result.journalVoucherId);
      expect([gl.get(asset), gl.get(service) ?? 0, gl.get(W.vat)]).toEqual([400, 0, 52]);

      const looks = async () => (await call("GET", `/api/fixed-assets/lookups?${qs()}`)).body.billLines.find((l: any) => l.bill === goods.invoiceNumber);
      expect([(await looks()).amount, (await looks()).outside]).toEqual(["4400.00", "0.00"]);
      const [billLine] = await rowsOf(sql`select id from "PurchaseBillLine" where "purchaseBillId" = ${goods.id}`);
      const returned = await act("bills", goods.id, "return", { returnDate: "2025-10-20", lines: [{ billLineId: billLine.id, qty: 1 }], acknowledge: true });
      expect([200, 201], JSON.stringify(returned.body)).toContain(returned.status);
      const back = await net(returned.body.result.journalVoucherId);
      expect([back.get(asset), back.get(service)]).toEqual([-1100, 100]);
      expect([(await looks()).amount, (await looks()).outside]).toEqual(["3300.00", "0.00"]);
      expect((await act("bills", freight.id, "reverse", { date: "2025-10-20" })).body.message).toMatch(/returns first/);
    });
  });
});
