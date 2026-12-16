import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { DB_READY, startApi, uniq, type Res } from "./helpers";
import { netBlockOf } from "../src/lib/ledgerReportLayout";

// The Details of a bill's ledger line: its terms by name, the bill's totals, and the "Other criteria" filters as lists to include.
describe.skipIf(!DB_READY)("Ledger report — bill details and multi-select criteria (API)", () => {
  let call: (m: string, p: string, b?: unknown) => Promise<Res>;
  let close: () => Promise<void>;
  let db: any;
  const tag = uniq();
  const c = (s: string) => `${s}${tag}`.slice(0, 20);
  const W: Record<string, number> = {};
  const NOW = sql`now()`;
  const ins = async (table: string, vals: Record<string, unknown>) => {
    const keys = Object.keys(vals);
    const r = await db.execute(sql`insert into ${sql.identifier(table)} (${sql.join(keys.map((k) => sql.identifier(k)), sql`, `)}) values (${sql.join(keys.map((k) => sql`${vals[k]}`), sql`, `)}) returning id`);
    return r[0].id as number;
  };
  const report = async (extra: Record<string, string> = {}, ledgers = `${W.vendor},${W.purch}`) => {
    const q = new URLSearchParams({ companyId: String(W.co), branchId: String(W.br), fiscalYear: "2082/83", from: "2025-07-17", to: "2026-07-16", ledgerIds: ledgers, pageSize: "50", ...extra });
    return call("GET", `/api/ledger-report?${q}`);
  };

  beforeAll(async () => {
    ({ call, close } = await startApi());
    ({ db } = await import("../server/db"));
    W.co = await ins("Company", { code: c("T"), name: `ZZ Ledger Details ${tag}`, isActive: false, updatedAt: NOW });
    W.br = await ins("Branch", { companyId: W.co, code: c("B"), name: "Branch", updatedAt: NOW });
    await ins("FiscalYear", { companyId: W.co, code: "2082/83", startDate: "2025-07-17", endDate: "2026-07-16", isCurrent: true, updatedAt: NOW });
    const grp = await ins("AccountGroup", { companyId: W.co, code: c("G"), description: "Grp", type: "EXPENSE", updatedAt: NOW });
    const sg = await ins("AccountSubGroup", { code: c("S"), description: "Sub", accountGroupId: grp, updatedAt: NOW });
    const gl = (code: string, normal = "DEBIT") => ins("GeneralLedger", { companyId: W.co, code: c(code), name: code, accountGroupId: grp, accountSubGroupId: sg, normalBalance: normal, updatedAt: NOW });
    W.vendor = await gl("VEND", "CREDIT"); W.purch = await gl("PURCH"); W.disc = await gl("DISC", "CREDIT"); W.freight = await gl("FRT");
    const pg = await ins("ProductGroup", { companyId: W.co, code: c("PG"), name: "PG", updatedAt: NOW });
    const psg = await ins("ProductSubGroup", { code: c("PSG"), name: "PSG", productGroupId: pg, updatedAt: NOW });
    W.pcs = await ins("ProductUnit", { companyId: W.co, code: c("PCS").slice(0, 10), name: `Pcs ${tag}`, updatedAt: NOW });
    W.rice = await ins("Product", { companyId: W.co, code: c("rice").slice(0, 10), description: "Rice", type: "STOCK", productSubGroupId: psg, updatedAt: NOW });
    W.oil = await ins("Product", { companyId: W.co, code: c("oil").slice(0, 10), description: "Oil", type: "STOCK", productSubGroupId: psg, updatedAt: NOW });
    for (const p of [W.rice, W.oil]) await ins("StockDetail", { productId: p, baseUnitId: W.pcs, purchaseGLId: W.purch, updatedAt: NOW });
    W.tDisc = await ins("PurchaseTerm", { companyId: W.co, code: c("DISC10"), name: "Trade Discount", updatedAt: NOW, nature: "DEDUCTIVE", sequence: 10, defaultCalcType: "PERCENT", defaultValue: 10, generalLedgerId: W.disc });
    W.tFreight = await ins("PurchaseTerm", { companyId: W.co, code: c("FRT50"), name: "Freight", updatedAt: NOW, nature: "ADDITIVE", sequence: 20, defaultCalcType: "AMOUNT", defaultValue: 50, generalLedgerId: W.freight });
    // one bill: Rice 10 x 100 = 1,000.00; Trade Discount 10% (-100.00); Freight (+50.00) = 950.00
    const bill = await call("POST", "/api/purchase/bills", { companyId: W.co, branchId: W.br, invoiceDate: "2025-10-14", vendorGLId: W.vendor, vendorInvoiceNo: `V1${tag}`, lines: [{ productId: W.rice, qty: 10, rate: 100 }], terms: [{ termId: W.tDisc }, { termId: W.tFreight }] });
    expect(bill.status, JSON.stringify(bill.body)).toBe(201);
    expect((await call("POST", `/api/purchase/bills/${bill.body.result.id}/post?companyId=${W.co}`, {})).status).toBe(200);
  });

  afterAll(async () => {
    if (W.co) {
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
        await tx.execute(sql`delete from "StockDetail" where "productId" in (select id from "Product" where "companyId" = ${co})`);
        await tx.execute(sql`delete from "Product" where "companyId" = ${co}`);
        await tx.execute(sql`delete from "ProductSubGroup" where "productGroupId" in (select id from "ProductGroup" where "companyId" = ${co})`);
        for (const t of ["ProductGroup", "ProductUnit", "PurchaseTerm"]) await tx.execute(sql`delete from ${sql.identifier(t)} where "companyId" = ${co}`);
        await tx.execute(sql`delete from "GeneralLedger" where "companyId" = ${co}`);
        await tx.execute(sql`delete from "AccountSubGroup" where "accountGroupId" in (select id from "AccountGroup" where "companyId" = ${co})`);
        for (const t of ["AccountGroup", "FiscalYear", "Branch"]) await tx.execute(sql`delete from ${sql.identifier(t)} where "companyId" = ${co}`);
        await tx.execute(sql`delete from "Company" where id = ${co}`);
      });
    }
    await close();
  });

  it("sends the bill's terms by name and its stored totals, and the net matches the party's ledger line", async () => {
    const r = await report();
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const party = r.body.rows.find((x: any) => x.generalLedgerId === W.vendor);
    expect(party.terms).toEqual([{ name: "Trade Discount", nature: "DEDUCTIVE", amount: "100.000000" }, { name: "Freight", nature: "ADDITIVE", amount: "50.000000" }]);
    expect(Number(party.docTotals.basic)).toBe(1000);
    expect(Number(party.docTotals.total)).toBe(950);
    const block = netBlockOf(party)!;
    expect(block).toMatchObject({ basic: 100000n, net: 95000n, other: 0n, ledgerLine: 95000n, ties: true });
    expect(block.terms.map((t) => `${t.sign} ${t.name} ${t.amount}`)).toEqual(["− Trade Discount 10000", "+ Freight 5000"]);
  });

  it("on another ledger of the same bill the net is the whole bill, not that ledger's line", async () => {
    const purchase = (await report()).body.rows.find((x: any) => x.generalLedgerId === W.purch);
    expect(Number(purchase.debit)).toBe(1000);
    const block = netBlockOf(purchase)!;
    expect(block).toMatchObject({ net: 95000n, ledgerLine: 100000n, ties: false });
  });

  it("filters by several products: a line is kept when it has ANY ticked product", async () => {
    expect((await report({ productId: `${W.rice}` })).body.rows.length).toBe(2);
    expect((await report({ productId: `${W.oil},${W.rice}` })).body.rows.length).toBe(2);
    expect((await report({ productId: `${W.oil}` })).body.rows.length).toBe(0);
    expect((await report({ productId: "abc" })).status).toBe(400);
  });

  it("takes status as a list: Posted + Drafts is the same as ALL", async () => {
    const posted = await report({ status: "POSTED" });
    const both = await report({ status: "POSTED,DRAFT" });
    const all = await report({ status: "ALL" });
    expect(both.body.rows.length).toBe(all.body.rows.length);
    expect(both.body.rows.length).toBeGreaterThanOrEqual(posted.body.rows.length);
    expect((await report({ status: "DRAFT" })).body.rows.length).toBe(0);
    expect((await report({ status: "POSTED,NOPE" })).status).toBe(400);
  });

  it("takes several sub-ledgers as a list and rejects a bad id", async () => {
    expect((await report({ subLedgerId: "1,2" })).status).toBe(200);
    expect((await report({ subLedgerId: "x" })).status).toBe(400);
  });
});
