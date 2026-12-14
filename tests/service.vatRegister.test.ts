import { beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { DB_READY, uniq } from "./helpers";

// VAT registers built from posted documents. Everything is rolled back.
describe.skipIf(!DB_READY)("VAT registers", () => {
  let db: any;
  let sales: typeof import("../server/services/salesInvoice");
  let R: typeof import("../server/services/returnNotes");
  let vatRegisters: typeof import("../server/services/vatRegister").vatRegisters;
  let P: typeof import("../server/services/purchase");
  let PR: typeof import("../server/services/purchase/purchaseReturn");
  class Rollback extends Error {}
  const NOW = sql`now()`;
  const ACTOR = { userId: null };

  beforeAll(async () => {
    ({ db } = await import("../server/db"));
    sales = await import("../server/services/salesInvoice");
    R = await import("../server/services/returnNotes");
    ({ vatRegisters } = await import("../server/services/vatRegister"));
    P = await import("../server/services/purchase");
    PR = await import("../server/services/purchase/purchaseReturn");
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

  const bill = async (tx: any, w: W, extra: Record<string, unknown> = {}) => {
    const s = await P.savePurchaseBill({
      companyId: w.companyId, branchId: w.branchId, invoiceDate: "2025-10-14", fiscalYear: "2082/83", vendorGLId: w.vendor, vendorInvoiceNo: "V-1",
      lines: [{ productId: w.productId, qty: 3, rate: 100 }], terms: [{ termId: w.purchaseTerm }], ...extra,
    } as any, ACTOR, { tx });
    await P.postPurchaseBill(s.id, ACTOR, { tx });
    return s.id as number;
  };
  const vatMasters = async (tx: any, w: W) => {
    await tx.execute(sql`update "SalesTerm" set "vatTreatment" = 'OUTPUT_VAT' where id = ${w.salesTerm}`);
    await tx.execute(sql`update "PurchaseTerm" set "vatTreatment" = 'INPUT_VAT' where id = ${w.purchaseTerm}`);
  };
  const MONTH = { from: "2025-09-17", to: "2025-10-17" }; // Ashwin 2082
  const NEXT = { from: "2025-10-18", to: "2025-11-16" }; // Kartik 2082
  const report = (tx: any, w: W, range = MONTH) => vatRegisters({ companyId: w.companyId, ...range }, { tx });
  const pickAmounts = (r: any) => ({ total: r.total, exempt: r.exempt, taxable: r.taxable, tax: r.tax });

  it("enters invoices, bills and their returns, and works out the net VAT", async () => {
    await run(async (tx, w) => {
      await vatMasters(tx, w);
      const inv = await invoice(tx, w); // 4 x 100 + 13%
      const billId = await bill(tx, w); // 3 x 100 + 13%
      await R.createReturnNote({ companyId: w.companyId, branchId: w.branchId, kind: "SALES", salesInvoiceId: inv.id, returnDate: "2025-10-15", reason: "damaged", lines: [{ salesInvoiceLineId: inv.line, qty: 1 }] }, ACTOR, { tx, acknowledge: true });
      const line = ((await tx.execute(sql`select id from "PurchaseBillLine" where "purchaseBillId" = ${billId}`)) as any[])[0].id;
      await PR.createPurchaseReturn({ companyId: w.companyId, billId, returnDate: "2025-10-15", reason: "wrong", lines: [{ billLineId: line, qty: 1 }] }, ACTOR, { tx, acknowledge: true });
      await R.createReturnNote({ companyId: w.companyId, branchId: w.branchId, kind: "PURCHASE", partyGLId: w.vendor, returnDate: "2025-10-16", reason: "old stock", lines: [{ productId: w.productId, qty: 1, rate: 50 }], terms: [{ termId: w.purchaseTerm }] }, ACTOR, { tx, acknowledge: true });

      const r = await report(tx, w);
      expect(r.books.sales.rows.map(pickAmounts)).toEqual([{ total: "400.00", exempt: "0.00", taxable: "400.00", tax: "52.00" }]);
      expect(r.books.purchase.rows.map(pickAmounts)).toEqual([{ total: "300.00", exempt: "0.00", taxable: "300.00", tax: "39.00" }]);
      expect(r.books.purchase.rows[0].invoiceNo).toBe("V-1");
      expect(r.books.salesReturn.rows.map((x: any) => [x.qty, x.taxable, x.tax])).toEqual([["1", "100.00", "13.00"]]);
      expect(r.books.purchaseReturn.rows.map((x: any) => [x.qty, x.taxable, x.tax])).toEqual([["1", "100.00", "13.00"], ["1", "50.00", "6.50"]]);
      expect(r.summary).toEqual({ salesTax: "52.00", salesReturnTax: "13.00", purchaseTax: "39.00", purchaseReturnTax: "19.50", netPayable: "19.50" });
      expect((await report(tx, w, NEXT)).books.sales.rows).toEqual([]);
    });
  });

  it("puts a bill without VAT in the exempt column and a capital bill in the capital columns", async () => {
    await run(async (tx, w) => {
      await vatMasters(tx, w);
      await bill(tx, w, { terms: [] });
      const asset = await ins(tx, "Product", { companyId: w.companyId, code: "RACK", description: "Rack", type: "NON_STOCK", productSubGroupId: ((await tx.execute(sql`select "productSubGroupId" as id from "Product" where id = ${w.productId}`)) as any[])[0].id, updatedAt: NOW });
      await ins(tx, "NonStockDetail", { productId: asset, unitId: w.unitId, salesGLId: w.salesGL, purchaseGLId: w.purchaseGL, updatedAt: NOW });
      await bill(tx, w, { vendorInvoiceNo: "V-2", purchaseType: "GOODS_PURCHASE_CAPITAL", lines: [{ productId: asset, qty: 3, rate: 100 }] });
      const book = (await report(tx, w)).books.purchase;
      expect(book.rows.map((x: any) => [x.invoiceNo, x.total, x.exempt, x.taxable, x.capitalValue, x.capitalTax])).toEqual([["V-1", "300.00", "300.00", "0.00", "0.00", "0.00"], ["V-2", "300.00", "0.00", "0.00", "300.00", "39.00"]]);
    });
  });

  it("leaves out an invoice reversed in its own month, and enters a later reversal as a negative row in that month", async () => {
    await run(async (tx, w) => {
      await vatMasters(tx, w);
      const same = await bill(tx, w);
      await P.reversePurchaseBill(same, ACTOR, { tx, date: "2025-10-15", reason: "wrong" });
      const later = await bill(tx, w, { vendorInvoiceNo: "V-9" });
      await P.reversePurchaseBill(later, ACTOR, { tx, date: "2025-11-01", reason: "cancelled" });
      expect((await report(tx, w)).books.purchase.rows.map((x: any) => [x.invoiceNo, x.tax])).toEqual([["V-9", "39.00"]]);
      expect((await report(tx, w, NEXT)).books.purchase.rows.map((x: any) => [x.invoiceNo, x.total, x.tax])).toEqual([["V-9", "-300.00", "-39.00"]]);
      expect((await report(tx, w, { from: MONTH.from, to: NEXT.to })).books.purchase.totals.tax).toBe("0.00");
    });
  });

  it("takes an import into the import columns from its cost assessment, not from the foreign supplier's bill", async () => {
    await run(async (tx, w) => {
      const billId = await bill(tx, w, { invoiceType: "IMPORT", terms: [], importDetail: { customsDeclarationNo: "M-77", customsDeclarationDate: "2025-10-10" } });
      const before = (await report(tx, w)).books.purchase;
      expect(before.rows).toEqual([]);
      expect(before.warnings.join(" ")).toMatch(/without an applied cost assessment/);
      const vat = await ins(tx, "PurchaseTerm", {
        companyId: w.companyId, code: "IMPVAT", name: "Import VAT", category: "COSTING", nature: "ADDITIVE", defaultCalcType: "PERCENT", defaultValue: 13, calcBase: "ITEM_VALUE",
        vatTreatment: "IMPORT_INPUT_VAT", affectsStockValue: false, generalLedgerId: w.taxGL, defaultAgainstLedgerId: w.vendor, updatedAt: NOW,
      });
      const a = await P.createImportAssessment({ companyId: w.companyId, branchId: w.branchId, importBillId: billId, assessmentDate: "2025-10-15", terms: [{ termId: vat, allocationBasis: "VALUE" }] }, ACTOR, { tx });
      await P.applyImportAssessment((a as any).id, w.companyId, ACTOR, { tx });
      const book = (await report(tx, w)).books.purchase;
      expect(book.rows.map((x: any) => [x.date, x.declarationNo, x.total, x.importValue, x.importTax, x.taxable])).toEqual([["2025-10-10", "M-77", "300.00", "300.00", "39.00", "0.00"]]);
    });
  });

  // Laptop (VAT, 100000 + duty 10000) and Book (No VAT, 50000 + duty 2500) on one declaration.
  const importCase = async (tx: any, w: W, type: "IMPORT" | "LOCAL" = "IMPORT") => {
    const billId = await bill(tx, w, {
      ...(type === "IMPORT" ? { invoiceType: "IMPORT", importDetail: { customsDeclarationNo: "M-88", customsDeclarationDate: "2025-10-10" } } : {}),
      terms: [], lines: [{ productId: w.productId, qty: 1, rate: 100000 }, { productId: w.productId, qty: 1, rate: 50000 }],
    });
    const lines = ((await tx.execute(sql`select id from "PurchaseBillLine" where "purchaseBillId" = ${billId} order by "lineNumber"`)) as any[]).map((l) => l.id as number);
    const charge = (code: string, extra: Record<string, unknown>) => ins(tx, "PurchaseTerm", {
      companyId: w.companyId, code, name: code, category: "COSTING", nature: "ADDITIVE", defaultCalcType: "AMOUNT", defaultValue: 0, calcBase: "ITEM_VALUE",
      generalLedgerId: w.taxGL, defaultAgainstLedgerId: w.vendor, updatedAt: NOW, ...extra,
    });
    const duty = await charge("DUTY", {}), clearing = await charge("CLEAR", {});
    const vat = await charge("IMPVAT", { defaultCalcType: "PERCENT", defaultValue: 13, vatTreatment: "IMPORT_INPUT_VAT", affectsStockValue: false });
    const dutyTerm = { termId: duty, allocationBasis: "VALUE", inputAmount: 12500, allocationMode: "MANUAL", manualAmounts: [{ purchaseBillLineId: lines[0], amount: 10000 }, { purchaseBillLineId: lines[1], amount: 2500 }] };
    const clearingTerm = { termId: clearing, allocationBasis: "VALUE", inputAmount: 3000, inVatBase: false };
    const apply = async (terms: any[], exemptLineIds: number[]) => {
      const a = await P.createImportAssessment({ companyId: w.companyId, branchId: w.branchId, importBillId: billId, assessmentDate: "2025-10-15", terms, exemptLineIds }, ACTOR, { tx });
      const done = await P.applyImportAssessment((a as any).id, w.companyId, ACTOR, { tx });
      return { id: (a as any).id as number, warnings: (done as any).warnings as string[] };
    };
    return { billId, lines, vat, dutyTerm, clearingTerm, apply };
  };
  const registerRows = async (tx: any, w: W) => (await report(tx, w)).books.purchase.rows.map((x: any) => [x.total, x.exempt, x.importValue, x.importTax, x.taxable, x.tax]);

  it("splits an import into exempted value and taxable value with only the ticked charges in the VAT base", async () => {
    await run(async (tx, w) => {
      const c = await importCase(tx, w);
      const done = await c.apply([c.dutyTerm, c.clearingTerm, { termId: c.vat, allocationBasis: "VALUE" }], [c.lines[1]]);
      expect(done.warnings.join(" ")).not.toMatch(/import VAT entered/);
      expect(await registerRows(tx, w)).toEqual([["165500.00", "55500.00", "110000.00", "14300.00", "0.00", "0.00"]]);
    });
  });

  it("takes the VAT typed from the customs paper, quietly when it is off by rounding and with a warning otherwise", async () => {
    for (const [typed, warns] of [["14300.01", false], ["14301.00", false], ["14305.00", true]] as const) {
      await run(async (tx, w) => {
        const c = await importCase(tx, w);
        const done = await c.apply([c.dutyTerm, { termId: c.vat, allocationBasis: "VALUE", isOverridden: true, overrideAmount: typed }], [c.lines[1]]);
        expect(done.warnings.some((x) => /import VAT entered/.test(x))).toBe(warns);
        expect((await registerRows(tx, w))[0].slice(2, 4)).toEqual(["110000.00", typed]);
      });
    }
  });

  it("does not count the goods twice when a later assessment adds a charge", async () => {
    await run(async (tx, w) => {
      const c = await importCase(tx, w);
      await c.apply([c.dutyTerm, { termId: c.vat, allocationBasis: "VALUE" }], [c.lines[1]]);
      await c.apply([{ ...c.dutyTerm, inputAmount: 1000, allocationMode: "MANUAL", manualAmounts: [{ purchaseBillLineId: c.lines[0], amount: 1000 }] }, { termId: c.vat, allocationBasis: "VALUE" }], [c.lines[1]]);
      expect(await registerRows(tx, w)).toEqual([["162500.00", "52500.00", "110000.00", "14300.00", "0.00", "0.00"], ["1000.00", "0.00", "1000.00", "130.00", "0.00", "0.00"]]);
    });
  });

  it("includes the duty of an earlier assessment when the VAT comes in a later one", async () => {
    await run(async (tx, w) => {
      const c = await importCase(tx, w);
      await c.apply([c.dutyTerm], []);
      await c.apply([{ termId: c.vat, allocationBasis: "VALUE" }], [c.lines[1]]);
      expect(await registerRows(tx, w)).toEqual([["162500.00", "52500.00", "110000.00", "14300.00", "0.00", "0.00"]]);
    });
  });

  it("keeps an unticked charge of an earlier assessment as exempted value when the VAT comes later", async () => {
    await run(async (tx, w) => {
      const c = await importCase(tx, w);
      await c.apply([c.clearingTerm], []);
      await c.apply([{ termId: c.vat, allocationBasis: "VALUE" }], [c.lines[1]]);
      expect(await registerRows(tx, w)).toEqual([["153000.00", "53000.00", "100000.00", "13000.00", "0.00", "0.00"]]);
    });
  });

  it("subtracts an earlier unticked deduction from the exempted value", async () => {
    await run(async (tx, w) => {
      const c = await importCase(tx, w);
      const rebate = await ins(tx, "PurchaseTerm", {
        companyId: w.companyId, code: "REBATE", name: "REBATE", category: "COSTING", nature: "DEDUCTIVE", defaultCalcType: "AMOUNT", defaultValue: 0, calcBase: "ITEM_VALUE",
        generalLedgerId: w.taxGL, defaultAgainstLedgerId: w.vendor, updatedAt: NOW,
      });
      await c.apply([{ termId: rebate, allocationBasis: "VALUE", inputAmount: 3000, inVatBase: false }], []);
      await c.apply([{ termId: c.vat, allocationBasis: "VALUE" }], [c.lines[1]]);
      expect((await registerRows(tx, w))[0].slice(0, 3)).toEqual(["147000.00", "47000.00", "100000.00"]);
    });
  });

  it("enters a later unticked charge as exempted value once the goods are declared", async () => {
    await run(async (tx, w) => {
      const c = await importCase(tx, w);
      await c.apply([{ termId: c.vat, allocationBasis: "VALUE" }], [c.lines[1]]);
      await c.apply([c.clearingTerm], [c.lines[1]]);
      expect(await registerRows(tx, w)).toEqual([["150000.00", "50000.00", "100000.00", "13000.00", "0.00", "0.00"], ["3000.00", "3000.00", "0.00", "0.00", "0.00", "0.00"]]);
    });
  });

  it("keeps a local cost assessment out of the import columns", async () => {
    await run(async (tx, w) => {
      const c = await importCase(tx, w, "LOCAL");
      await c.apply([c.dutyTerm], []);
      expect(await registerRows(tx, w)).toEqual([["150000.00", "150000.00", "0.00", "0.00", "0.00", "0.00"]]);
    });
  });

  it("enters an export in the export columns", async () => {
    await run(async (tx, w) => {
      await stockIn(tx, w, 10);
      const saved = await sales.saveSalesInvoice({
        companyId: w.companyId, branchId: w.branchId, invoiceDate: "2025-10-14", fiscalYear: "2082/83", customerGLId: w.customer, invoiceType: "EXPORT",
        exportDetail: { finalDestination: "India", customsDeclarationNo: "EX-5", customsDeclarationDate: "2025-10-15" }, lines: [{ productId: w.productId, qty: 2, rate: 500 }], terms: [],
      } as any, ACTOR, { tx });
      await sales.postSalesInvoice(saved.id, ACTOR, { tx });
      expect((await report(tx, w)).books.sales.rows.map((x: any) => [x.total, x.exportValue, x.exempt, x.country, x.exportDeclarationNo, x.exportDeclarationDate]))
        .toEqual([["1000.00", "1000.00", "0.00", "India", "EX-5", "2025-10-15"]]);
    });
  });
});
