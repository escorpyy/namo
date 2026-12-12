import { beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { DB_READY, uniq } from "./helpers";

describe.skipIf(!DB_READY)("financial adjustment notes", () => {
  let db: any;
  let sales: typeof import("../server/services/salesInvoice");
  let notes: typeof import("../server/services/financialNotes");
  let openDocuments: typeof import("../server/services/billSettlement").openDocuments;
  let stockBalance: typeof import("../server/services/stockLedger").stockBalance;
  class Rollback extends Error {}
  const NOW = sql`now()`;
  const ACTOR = { userId: null };

  beforeAll(async () => {
    ({ db } = await import("../server/db"));
    sales = await import("../server/services/salesInvoice");
    notes = await import("../server/services/financialNotes");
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
    const companyId = await ins(tx, "Company", { code: code("CO"), name: `Financial note test ${tag}`, updatedAt: NOW });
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
    const adjustmentGL = await gl("REVENUE", "ADJ", "DEBIT");
    const purchaseGL = await gl("EXPENSE", "PURC", "DEBIT");
    const taxGL = await gl("LIABILITY", "TAX", "CREDIT");
    const unitId = await ins(tx, "ProductUnit", { companyId, code: code("UNIT"), name: "Unit", updatedAt: NOW });
    const pg = await ins(tx, "ProductGroup", { companyId, code: code("PG"), name: "Products", updatedAt: NOW });
    const psg = await ins(tx, "ProductSubGroup", { code: code("PSG"), name: "Goods", productGroupId: pg, updatedAt: NOW });
    const productId = await ins(tx, "Product", { companyId, code: code("ITEM"), description: "Item", type: "STOCK", productSubGroupId: psg, updatedAt: NOW });
    await ins(tx, "StockDetail", { productId, baseUnitId: unitId, salesGLId: salesGL, salesReturnGLId: adjustmentGL, purchaseGLId: purchaseGL, updatedAt: NOW });
    const salesTerm = await ins(tx, "SalesTerm", { companyId, code: code("SVAT"), name: "VAT", category: "GENERAL", nature: "ADDITIVE", isMandatory: false, defaultCalcType: "PERCENT", defaultValue: 13, calcBase: "RUNNING_TOTAL", generalLedgerId: taxGL, updatedAt: NOW });
    return { companyId, branchId, customer, vendor, salesGL, adjustmentGL, purchaseGL, productId, salesTerm, unitId };
  }
  type World = Awaited<ReturnType<typeof world>>;
  const run = async (body: (tx: any, w: World) => Promise<void>) => {
    try {
      await db.transaction(async (tx: any) => { await body(tx, await world(tx)); throw new Rollback(); });
    } catch (e) { if (!(e instanceof Rollback)) throw e; }
  };
  const invoice = async (tx: any, w: World, addOpeningStock = true) => {
    if (addOpeningStock) await ins(tx, "StockMovement", { companyId: w.companyId, branchId: w.branchId, productId: w.productId, movementDate: "2025-07-17", qty: 10, sourceType: "OPENING_STOCK", sourceId: 1, sourceLineId: 1 });
    const saved = await sales.saveSalesInvoice({
      companyId: w.companyId, branchId: w.branchId, invoiceDate: "2025-10-14", fiscalYear: "2082/83", customerGLId: w.customer,
      lines: [{ productId: w.productId, qty: 4, rate: 100 }], terms: [{ termId: w.salesTerm }],
    }, ACTOR, { tx });
    await sales.postSalesInvoice(saved.id, ACTOR, { tx });
    return saved.id as number;
  };
  const voucherLines = async (tx: any, id: number) => (await tx.execute(sql`
    select "generalLedgerId" as gl, debit::float8 as dr, credit::float8 as cr
      from "JournalVoucherLine" where "journalVoucherId" = ${id} order by "generalLedgerId"
  `)) as { gl: number; dr: number; cr: number }[];

  it("posts balanced customer credits and vendor debits, scopes invoice application, preserves stock, and reverses immutably", async () => {
    await run(async (tx, w) => {
      const invoiceId = await invoice(tx, w);
      const secondInvoiceId = await invoice(tx, w, false);
      const stockBefore = (await stockBalance(tx, { companyId: w.companyId, productId: w.productId })).reduce((sum, r) => sum + Number(r.qty), 0);
      const credit = await notes.createFinancialNote({
        companyId: w.companyId, branchId: w.branchId, kind: "CREDIT", noteDate: "2025-11-01", fiscalYear: "2082/83",
        partyGLId: w.customer, reason: "Price adjustment", lines: [{ generalLedgerId: w.adjustmentGL, amount: "25.00" }],
        allocations: [{ documentId: invoiceId, amount: "20.00" }, { documentId: secondInvoiceId, amount: "5.00" }],
      }, ACTOR, { tx });
      expect(credit).toMatchObject({ kind: "CREDIT", totalAmount: "25.00", appliedAmount: "25.00", availableAmount: "0.00" });
      expect(await voucherLines(tx, credit.journalVoucherId)).toEqual([
        { gl: w.customer, dr: 0, cr: 25 }, { gl: w.adjustmentGL, dr: 25, cr: 0 },
      ]);
      const open = await openDocuments(tx, { companyId: w.companyId, kind: "SALES_INVOICE", generalLedgerId: w.customer });
      expect(open.find((d) => d.id === invoiceId)?.outstanding).toBe("432.00");
      expect(open.find((d) => d.id === secondInvoiceId)?.outstanding).toBe("447.00");
      expect((await stockBalance(tx, { companyId: w.companyId, productId: w.productId })).reduce((sum, r) => sum + Number(r.qty), 0)).toBe(stockBefore);

      const debit = await notes.createFinancialNote({
        companyId: w.companyId, branchId: w.branchId, kind: "DEBIT", noteDate: "2025-11-02", fiscalYear: "2082/83",
        partyGLId: w.vendor, reason: "Purchase price adjustment", lines: [{ generalLedgerId: w.purchaseGL, amount: "12.50" }],
      }, ACTOR, { tx });
      expect(debit).toMatchObject({ kind: "DEBIT", totalAmount: "12.50", appliedAmount: "0.00" });
      expect(await voucherLines(tx, debit.journalVoucherId)).toEqual([
        { gl: w.vendor, dr: 12.5, cr: 0 }, { gl: w.purchaseGL, dr: 0, cr: 12.5 },
      ]);
      // drizzle wraps the database error: the trigger's own message is on .cause
      const tamper = await tx.transaction((nested: any) => nested.execute(sql`update "FinancialNote" set reason = 'tampered' where id = ${credit.id}`)).then(() => "", (e: any) => String(e?.cause?.message ?? e?.message));
      expect(tamper).toMatch(/cannot be changed or deleted/i);

      await notes.reverseFinancialNote(credit.id, w.companyId, ACTOR, { date: "2025-11-03", reason: "Issued in error" }, { tx });
      const reversals = await tx.execute(sql`select count(*)::int as n from "JournalVoucher" where "reversalOfId" = ${credit.journalVoucherId} and "isPosted"`);
      expect(reversals[0].n).toBe(1);
      const afterReverse = await openDocuments(tx, { companyId: w.companyId, kind: "SALES_INVOICE", generalLedgerId: w.customer });
      expect(afterReverse.find((d) => d.id === invoiceId)?.outstanding).toBe("452.00");
      expect(afterReverse.find((d) => d.id === secondInvoiceId)?.outstanding).toBe("452.00");
      expect((await stockBalance(tx, { companyId: w.companyId, productId: w.productId })).reduce((sum, r) => sum + Number(r.qty), 0)).toBe(stockBefore);
    });
  });
});
