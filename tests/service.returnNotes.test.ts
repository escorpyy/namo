import { beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { DB_READY, uniq } from "./helpers";

// Sales returns (against an invoice and without one) and purchase returns without a bill. Everything is rolled back.
describe.skipIf(!DB_READY)("return notes", () => {
  let db: any;
  let sales: typeof import("../server/services/salesInvoice");
  let R: typeof import("../server/services/returnNotes");
  let openDocuments: typeof import("../server/services/billSettlement").openDocuments;
  let stockBalance: typeof import("../server/services/stockLedger").stockBalance;
  class Rollback extends Error {}
  const NOW = sql`now()`;
  const ACTOR = { userId: null };

  beforeAll(async () => {
    ({ db } = await import("../server/db"));
    sales = await import("../server/services/salesInvoice");
    R = await import("../server/services/returnNotes");
    ({ openDocuments } = await import("../server/services/billSettlement"));
    ({ stockBalance } = await import("../server/services/stockLedger"));
  });

  const ins = async (tx: any, table: string, vals: Record<string, unknown>) => {
    const keys = Object.keys(vals);
    const q = sql`insert into ${sql.identifier(table)} (${sql.join(keys.map((k) => sql.identifier(k)), sql`, `)}) values (${sql.join(keys.map((k) => sql`${vals[k]}`), sql`, `)}) returning id`;
    return (await tx.execute(q))[0].id as number;
  };

  async function world(tx: any) {
    const tag = uniq();
    const code = (s: string) => `${s}${tag}`.slice(0, 10);
    const companyId = await ins(tx, "Company", { code: code("CO"), name: `Return test ${tag}`, updatedAt: NOW });
    const branchId = await ins(tx, "Branch", { companyId, code: code("BR"), name: `Branch ${tag}`, updatedAt: NOW });
    await ins(tx, "FiscalYear", { companyId, code: "2082/83", startDate: "2025-07-17", endDate: "2026-07-16", isCurrent: true, updatedAt: NOW });
    const gl = async (type: string, key: string, normal: string, glType = "OTHER") => {
      const group = await ins(tx, "AccountGroup", { companyId, code: code(`G${key}`), description: key, type, updatedAt: NOW });
      const sub = await ins(tx, "AccountSubGroup", { code: code(`S${key}`), description: key, accountGroupId: group, updatedAt: NOW });
      return ins(tx, "GeneralLedger", { companyId, code: code(key), name: key, accountGroupId: group, accountSubGroupId: sub, normalBalance: normal, glType, updatedAt: NOW });
    };
    const customer = await gl("ASSET", "CUST", "DEBIT", "CUSTOMER");
    const vendor = await gl("LIABILITY", "VEND", "CREDIT", "VENDOR");
    const salesGL = await gl("REVENUE", "SALE", "CREDIT");
    const returnGL = await gl("REVENUE", "SRET", "DEBIT");
    const purchaseGL = await gl("EXPENSE", "PURC", "DEBIT");
    const taxGL = await gl("LIABILITY", "TAX", "CREDIT");
    const unitId = await ins(tx, "ProductUnit", { companyId, code: code("UNIT"), name: "Unit", updatedAt: NOW });
    const pg = await ins(tx, "ProductGroup", { companyId, code: code("PG"), name: "Products", updatedAt: NOW });
    const psg = await ins(tx, "ProductSubGroup", { code: code("PSG"), name: "Goods", productGroupId: pg, updatedAt: NOW });
    const productId = await ins(tx, "Product", { companyId, code: code("ITEM"), description: "Item", type: "STOCK", productSubGroupId: psg, updatedAt: NOW });
    await ins(tx, "StockDetail", { productId, baseUnitId: unitId, salesGLId: salesGL, salesReturnGLId: returnGL, purchaseGLId: purchaseGL, updatedAt: NOW });
    const vat = (table: string, name: string) => ins(tx, table, {
      companyId, code: code(name), name, category: "GENERAL", nature: "ADDITIVE", isMandatory: false,
      defaultCalcType: "PERCENT", defaultValue: 13, calcBase: "RUNNING_TOTAL", generalLedgerId: taxGL, updatedAt: NOW,
    });
    const salesTerm = await vat("SalesTerm", "OVAT");
    const purchaseTerm = await vat("PurchaseTerm", "IVAT");
    return { companyId, branchId, customer, vendor, salesGL, returnGL, purchaseGL, taxGL, productId, salesTerm, purchaseTerm, unitId };
  }
  type W = Awaited<ReturnType<typeof world>>;

  const run = async (body: (tx: any, w: W) => Promise<void>) => {
    try {
      await db.transaction(async (tx: any) => { await body(tx, await world(tx)); throw new Rollback(); });
    } catch (e) { if (!(e instanceof Rollback)) throw e; }
  };
  const stockIn = (tx: any, w: W, qty: number) => ins(tx, "StockMovement", { companyId: w.companyId, branchId: w.branchId, productId: w.productId, movementDate: "2025-07-17", qty, sourceType: "OPENING_STOCK", sourceId: 1, sourceLineId: 1 });
  const onHand = async (tx: any, w: W) => (await stockBalance(tx, { companyId: w.companyId, productId: w.productId })).reduce((a, r) => a + Number(r.qty), 0);
  const voucher = async (tx: any, id: number) => ((await tx.execute(sql`select "generalLedgerId" as gl, debit::float8 as dr, credit::float8 as cr from "JournalVoucherLine" where "journalVoucherId" = ${id}`)) as any[])
    .map((r) => [r.gl, r.dr, r.cr]).sort((a, b) => a[0] - b[0]);
  const sorted = (rows: number[][]) => rows.sort((a, b) => a[0] - b[0]);

  async function invoice(tx: any, w: W) {
    await stockIn(tx, w, 10);
    const saved = await sales.saveSalesInvoice({
      companyId: w.companyId, branchId: w.branchId, invoiceDate: "2025-10-14", fiscalYear: "2082/83", customerGLId: w.customer,
      lines: [{ productId: w.productId, qty: 4, rate: 100 }], terms: [{ termId: w.salesTerm }],
    }, ACTOR, { tx });
    await sales.postSalesInvoice(saved.id, ACTOR, { tx });
    const line = ((await tx.execute(sql`select id from "SalesInvoiceLine" where "salesInvoiceId" = ${saved.id}`)) as any[])[0].id as number;
    return { id: saved.id, line };
  }

  it("returns part of an invoice: posts the mirror voucher, brings stock back, lowers what is outstanding, and reverses", async () => {
    await run(async (tx, w) => {
      const inv = await invoice(tx, w);
      expect(await onHand(tx, w)).toBe(6);
      const input = { companyId: w.companyId, branchId: w.branchId, kind: "SALES" as const, salesInvoiceId: inv.id, returnDate: "2025-11-01", reason: "damaged" };
      const r = await R.createReturnNote({ ...input, lines: [{ salesInvoiceLineId: inv.line, qty: 1 }] }, ACTOR, { tx });
      expect(r).toMatchObject({ noteNumber: "SR001", basicAmount: "100.00", termAmount: "13.00", totalAmount: "113.00" });
      expect(await voucher(tx, r.journalVoucherId)).toEqual(sorted([[w.returnGL, 100, 0], [w.taxGL, 13, 0], [w.customer, 0, 113]]));
      expect(await onHand(tx, w)).toBe(7);
      const open = await openDocuments(tx, { companyId: w.companyId, kind: "SALES_INVOICE", generalLedgerId: w.customer });
      expect(open[0].outstanding).toBe("339.00"); // 452 - 113
      await expect(R.createReturnNote({ ...input, lines: [{ salesInvoiceLineId: inv.line, qty: 4 }] }, ACTOR, { tx })).rejects.toThrow(/more than what is left/);
      await expect(sales.reverseSalesInvoice(inv.id, ACTOR, { tx, reason: "wrong", date: "2025-11-02" })).rejects.toThrow(/sales returns first/);

      await R.reverseReturnNote(r.id, w.companyId, ACTOR, { tx, date: "2025-11-02", reason: "entered twice" });
      expect(await onHand(tx, w)).toBe(6);
      expect((await R.returnableInvoice(inv.id, w.companyId, { tx })).lines[0].returnableQty).toBe("4.000000");
      await expect(R.reverseReturnNote(r.id, w.companyId, ACTOR, { tx, date: "2025-11-02" })).rejects.toThrow(/already been reversed/);
    });
  });

  it("takes a sales return of goods with no invoice here, noting the old bill, and asks for a reason", async () => {
    await run(async (tx, w) => {
      const input = {
        companyId: w.companyId, branchId: w.branchId, kind: "SALES" as const, partyGLId: w.customer, returnDate: "2025-11-01",
        referenceNo: "OLD-778", referenceDate: "2019-02-10", lines: [{ productId: w.productId, qty: 2, rate: 50 }], terms: [{ termId: w.salesTerm }],
      };
      await expect(R.createReturnNote(input, ACTOR, { tx })).rejects.toThrow(/reason/i);
      const r = await R.createReturnNote({ ...input, reason: "old stock" }, ACTOR, { tx });
      expect(r).toMatchObject({ basicAmount: "100.00", termAmount: "13.00", totalAmount: "113.00" });
      expect(await onHand(tx, w)).toBe(2);
      const doc = await R.getReturnNote(r.id, w.companyId, { tx });
      expect(doc).toMatchObject({ referenceNo: "OLD-778", referenceDate: "2019-02-10", invoiceNumber: null, state: "POSTED" });
      const list = await R.listReturns({ companyId: w.companyId, branchId: w.branchId, fiscalYear: "2082/83", kind: "SALES", search: "OLD-778" }, { tx });
      expect(list.map((x) => x.noteNumber)).toEqual(["SR001"]);
    });
  });

  it("takes a purchase return without a bill, only for goods in stock", async () => {
    await run(async (tx, w) => {
      const input = {
        companyId: w.companyId, branchId: w.branchId, kind: "PURCHASE" as const, partyGLId: w.vendor, returnDate: "2025-11-01", reason: "from old system",
        lines: [{ productId: w.productId, qty: 3, rate: 10 }], terms: [{ termId: w.purchaseTerm }],
      };
      await expect(R.createReturnNote(input, ACTOR, { tx })).rejects.toThrow(/not enough stock/);
      await stockIn(tx, w, 5);
      const r = await R.createReturnNote(input, ACTOR, { tx });
      expect(r).toMatchObject({ noteNumber: "PR001", totalAmount: "33.90" });
      expect(await voucher(tx, r.journalVoucherId)).toEqual(sorted([[w.vendor, 33.9, 0], [w.purchaseGL, 0, 30], [w.taxGL, 0, 3.9]]));
      expect(await onHand(tx, w)).toBe(2);
    });
  });

  it("never lets a posted return be edited or deleted", async () => {
    await run(async (tx, w) => {
      await stockIn(tx, w, 5);
      const r = await R.createReturnNote({ companyId: w.companyId, branchId: w.branchId, kind: "PURCHASE", partyGLId: w.vendor, returnDate: "2025-11-01", reason: "x1", lines: [{ productId: w.productId, qty: 1, rate: 10 }] }, ACTOR, { tx });
      for (const q of [sql`update "ReturnNote" set "totalAmount" = 1 where id = ${r.id}`, sql`delete from "ReturnNote" where id = ${r.id}`, sql`delete from "ReturnNoteLine" where "returnNoteId" = ${r.id}`]) {
        await expect(tx.transaction((t: any) => t.execute(q))).rejects.toThrow();
      }
    });
  });
});
