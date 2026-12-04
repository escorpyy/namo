import { beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { DB_READY, uniq } from "./helpers";

// Bill-wise adjustment: a receipt pays off sales invoices, outstanding = total - settlements of posted, not-reversed vouchers.
describe.skipIf(!DB_READY)("bill-wise settlement", () => {
  let db: any;
  let inv: typeof import("../server/services/salesInvoice");
  let cb: typeof import("../server/services/cashBankVoucher");
  let bs: typeof import("../server/services/billSettlement");
  let jv: typeof import("../server/services/journalVoucher");
  class Rollback extends Error {}
  const NOW = sql`now()`;
  const ACTOR = { userId: null };
  beforeAll(async () => {
    ({ db } = await import("../server/db"));
    inv = await import("../server/services/salesInvoice");
    cb = await import("../server/services/cashBankVoucher");
    bs = await import("../server/services/billSettlement");
    jv = await import("../server/services/journalVoucher");
  });
  const ins = async (tx: any, table: string, vals: Record<string, unknown>) => {
    const keys = Object.keys(vals);
    return (await tx.execute(sql`insert into ${sql.identifier(table)} (${sql.join(keys.map((k) => sql.identifier(k)), sql`, `)}) values (${sql.join(keys.map((k) => sql`${vals[k]}`), sql`, `)}) returning id`))[0].id as number;
  };

  async function world(tx: any) {
    const tag = uniq(), code = (s: string) => `${s}${tag}`.slice(0, 10);
    const companyId = await ins(tx, "Company", { code: code("CO"), name: `Settle ${tag}`, updatedAt: NOW });
    const branchId = await ins(tx, "Branch", { companyId, code: code("BR"), name: `Branch ${tag}`, updatedAt: NOW });
    await ins(tx, "FiscalYear", { companyId, code: "2082/83", startDate: "2025-07-17", endDate: "2026-07-16", isCurrent: true, updatedAt: NOW });
    const group = async (type: string, label: string) => {
      const groupId = await ins(tx, "AccountGroup", { companyId, code: code(`G${label}`), description: label, type, updatedAt: NOW });
      const subGroupId = await ins(tx, "AccountSubGroup", { code: code(`S${label}`), description: label, accountGroupId: groupId, updatedAt: NOW });
      return { groupId, subGroupId };
    };
    const asset = await group("ASSET", "ASSET"), revenue = await group("REVENUE", "REV");
    const assetSub = asset.subGroupId, revenueSub = revenue.subGroupId;
    const gl = (sub: number, key: string, normal: string, glType = "OTHER", extra: Record<string, unknown> = {}) =>
      ins(tx, "GeneralLedger", { companyId, code: code(key), name: key, accountGroupId: sub === assetSub ? asset.groupId : revenue.groupId, accountSubGroupId: sub, normalBalance: normal, glType, updatedAt: NOW, ...extra });
    const customerGLId = await gl(assetSub, "CUST", "DEBIT", "CUSTOMER"), otherCustomerGLId = await gl(assetSub, "CUST2", "DEBIT", "CUSTOMER");
    const salesGLId = await gl(revenueSub, "SALES", "CREDIT"), cashGLId = await gl(assetSub, "CASH", "DEBIT", "OTHER", { isCashOrBank: true });
    const rebateGLId = await gl(assetSub, "REBATE", "DEBIT");
    const unitId = await ins(tx, "ProductUnit", { companyId, code: code("UNIT"), name: "Unit", updatedAt: NOW });
    const pg = await ins(tx, "ProductGroup", { companyId, code: code("PG"), name: "Products", updatedAt: NOW });
    const psg = await ins(tx, "ProductSubGroup", { code: code("PSG"), name: "Goods", productGroupId: pg, updatedAt: NOW });
    const productId = await ins(tx, "Product", { companyId, code: code("CONSULT"), description: "Consulting", type: "NON_STOCK", productSubGroupId: psg, updatedAt: NOW });
    await ins(tx, "NonStockDetail", { productId, unitId, salesGLId, purchaseGLId: salesGLId, updatedAt: NOW });
    return { companyId, branchId, customerGLId, otherCustomerGLId, cashGLId, rebateGLId, productId, unitId };
  }
  const run = async (body: (tx: any, w: Awaited<ReturnType<typeof world>>) => Promise<void>) => {
    try { await db.transaction(async (tx: any) => { await body(tx, await world(tx)); throw new Rollback(); }); } catch (e) { if (!(e instanceof Rollback)) throw e; }
  };
  const postedInvoice = async (tx: any, w: Awaited<ReturnType<typeof world>>, amount: number, customerGLId = w.customerGLId, date = "2025-10-10") => {
    const saved = await inv.saveSalesInvoice({ companyId: w.companyId, branchId: w.branchId, invoiceDate: date, fiscalYear: "2082/83", customerGLId, dueDays: 0,
      lines: [{ productId: w.productId, qty: 1, unitId: w.unitId, rate: amount }], terms: [] }, ACTOR, { tx });
    await inv.postSalesInvoice(saved.id, ACTOR, { tx });
    return saved.id as number;
  };
  const receipt = (w: Awaited<ReturnType<typeof world>>, amount: number, settlements: any[], extra: Record<string, unknown> = {}, customerGLId = w.customerGLId) => ({
    companyId: w.companyId, branchId: w.branchId, voucherDate: "2025-11-01", fiscalYear: "2082/83", cashBankLedgerId: w.cashGLId,
    lines: [{ generalLedgerId: customerGLId, receipt: amount }], settlements, ...extra,
  });
  const open = (tx: any, w: Awaited<ReturnType<typeof world>>, all = false) => bs.openDocuments(tx, { companyId: w.companyId, kind: "SALES_INVOICE", generalLedgerId: w.customerGLId, all });

  it("lists unpaid invoices, and only a POSTED voucher reduces what is outstanding", async () => {
    await run(async (tx, w) => {
      const a = await postedInvoice(tx, w, 100), b = await postedInvoice(tx, w, 250, w.customerGLId, "2025-10-12");
      expect((await open(tx, w)).map((d) => [d.id, d.outstanding])).toEqual([[a, "100.00"], [b, "250.00"]]);
      const draft = await cb.createVoucher(receipt(w, 150, [{ kind: "SALES_INVOICE", documentId: a, amount: 100 }, { kind: "SALES_INVOICE", documentId: b, amount: 50 }]), ACTOR, { tx });
      expect((await open(tx, w)).map((d) => d.outstanding)).toEqual(["100.00", "250.00"]); // a draft settles nothing yet
      await cb.postVoucher(draft.id, w.companyId, ACTOR, { tx });
      const after = await open(tx, w, true);
      expect(after.map((d) => [d.settled, d.outstanding])).toEqual([["100.00", "0.00"], ["50.00", "200.00"]]);
      expect((await open(tx, w)).map((d) => d.id)).toEqual([b]);
      expect((await bs.settlementsOf(tx, draft.id)).map((s) => [s.number.length > 0, s.amount])).toEqual([[true, "100.00"], [true, "50.00"]]);
      expect(await bs.outstandingTotal(tx, { companyId: w.companyId, kind: "SALES_INVOICE", generalLedgerId: w.customerGLId })).toEqual({ count: 1, total: "200.00" });
    });
  });

  it("reversing the voucher gives the money back to the invoice", async () => {
    await run(async (tx, w) => {
      const a = await postedInvoice(tx, w, 100);
      const v = await cb.createVoucher(receipt(w, 100, [{ kind: "SALES_INVOICE", documentId: a, amount: 100 }]), ACTOR, { tx, post: true });
      expect(await open(tx, w)).toHaveLength(0);
      await cb.reverseVoucher(v.id, w.companyId, ACTOR, { tx, date: "2025-11-05", reason: "Cheque bounced" });
      expect((await open(tx, w)).map((d) => d.outstanding)).toEqual(["100.00"]);
    });
  });

  it("refuses settlements the voucher or the invoice cannot carry", async () => {
    await run(async (tx, w) => {
      const a = await postedInvoice(tx, w, 100), other = await postedInvoice(tx, w, 80, w.otherCustomerGLId);
      const draftInvoice = (await inv.saveSalesInvoice({ companyId: w.companyId, branchId: w.branchId, invoiceDate: "2025-10-10", fiscalYear: "2082/83", customerGLId: w.customerGLId, dueDays: 0,
        lines: [{ productId: w.productId, qty: 1, unitId: w.unitId, rate: 10 }], terms: [] }, ACTOR, { tx })).id;
      const attempt = async (r: any) => { await tx.execute(sql`savepoint s`); try { await cb.createVoucher(r, ACTOR, { tx }); } catch (e) { await tx.execute(sql`rollback to savepoint s`); throw e; } };
      await expect(attempt(receipt(w, 100, [{ kind: "SALES_INVOICE", documentId: a, amount: 100.01 }]))).rejects.toMatchObject({ status: 409 }); // more than outstanding
      await expect(attempt(receipt(w, 50, [{ kind: "SALES_INVOICE", documentId: a, amount: 60 }]))).rejects.toMatchObject({ status: 409 }); // more than received
      await expect(attempt(receipt(w, 80, [{ kind: "SALES_INVOICE", documentId: other, amount: 80 }]))).rejects.toMatchObject({ status: 400 }); // another customer
      await expect(attempt(receipt(w, 10, [{ kind: "SALES_INVOICE", documentId: draftInvoice, amount: 10 }]))).rejects.toMatchObject({ status: 409 }); // not posted
      await expect(attempt(receipt(w, 50, [{ kind: "SALES_INVOICE", documentId: a, amount: 0 }]))).rejects.toMatchObject({ status: 400 });
      await expect(attempt(receipt(w, 50, [{ kind: "SALES_INVOICE", documentId: a, amount: 20 }, { kind: "SALES_INVOICE", documentId: a, amount: 20 }]))).rejects.toMatchObject({ status: 400 }); // twice
      await expect(attempt(receipt(w, 50, [{ kind: "SALES_INVOICE", documentId: 999999999, amount: 20 }]))).rejects.toMatchObject({ status: 404 });
      await expect(attempt(receipt(w, 50, [{ kind: "PURCHASE_BILL", documentId: a, amount: 20 }]))).rejects.toMatchObject({ status: 404 }); // wrong kind
    });
  });

  it("two vouchers cannot both use the same outstanding amount (checked again at posting)", async () => {
    await run(async (tx, w) => {
      const a = await postedInvoice(tx, w, 100);
      const v1 = await cb.createVoucher(receipt(w, 80, [{ kind: "SALES_INVOICE", documentId: a, amount: 80 }]), ACTOR, { tx });
      const v2 = await cb.createVoucher(receipt(w, 80, [{ kind: "SALES_INVOICE", documentId: a, amount: 80 }]), ACTOR, { tx }); // both drafts are fine
      await cb.postVoucher(v1.id, w.companyId, ACTOR, { tx });
      await tx.execute(sql`savepoint p`);
      await expect(cb.postVoucher(v2.id, w.companyId, ACTOR, { tx })).rejects.toMatchObject({ status: 409 });
      await tx.execute(sql`rollback to savepoint p`);
    });
  });

  it("a draft's settlements are rewritten with it; a posted voucher's settlements are frozen by the database", async () => {
    await run(async (tx, w) => {
      const a = await postedInvoice(tx, w, 100);
      const v = await cb.createVoucher(receipt(w, 100, [{ kind: "SALES_INVOICE", documentId: a, amount: 100 }]), ACTOR, { tx });
      await cb.updateVoucher(v.id, receipt(w, 100, [{ kind: "SALES_INVOICE", documentId: a, amount: 40 }]), ACTOR, { tx });
      expect((await bs.settlementsOf(tx, v.id)).map((s) => s.amount)).toEqual(["40.00"]);
      await cb.updateVoucher(v.id, receipt(w, 100, []), ACTOR, { tx });
      expect(await bs.settlementsOf(tx, v.id)).toHaveLength(0);
      await cb.updateVoucher(v.id, receipt(w, 100, [{ kind: "SALES_INVOICE", documentId: a, amount: 100 }]), ACTOR, { tx });
      await cb.postVoucher(v.id, w.companyId, ACTOR, { tx });
      await tx.execute(sql`savepoint f`);
      await expect(tx.execute(sql`delete from "BillSettlement" where "cashBankVoucherId" = ${v.id}`)).rejects.toThrow();
      await tx.execute(sql`rollback to savepoint f`);
    });
  });

  it("an advance (receipt beyond the settled invoices) can be applied to a later invoice, and undone with a reason", async () => {
    await run(async (tx, w) => {
      const a = await postedInvoice(tx, w, 100);
      const r = await cb.createVoucher(receipt(w, 500, [{ kind: "SALES_INVOICE", documentId: a, amount: 100 }]), ACTOR, { tx, post: true });
      const key = { companyId: w.companyId, kind: "SALES_INVOICE" as const, generalLedgerId: w.customerGLId };
      expect(await bs.openAdvances(tx, key)).toEqual([expect.objectContaining({ voucherId: r.id, amount: "500.00", used: "100.00", available: "400.00" })]);
      expect(await bs.advanceTotal(tx, key)).toEqual({ count: 1, total: "400.00" });
      const b = await postedInvoice(tx, w, 250, w.customerGLId, "2025-12-01");
      const apply = (items: any[], id = b) => bs.applyAdvancesFor(ACTOR, { companyId: w.companyId, kind: "SALES_INVOICE", documentId: id, date: "2025-12-05", items }, { tx });
      const attempt = async (fn: () => Promise<unknown>) => { await tx.execute(sql`savepoint s`); try { await fn(); } catch (e) { await tx.execute(sql`rollback to savepoint s`); throw e; } };
      await expect(attempt(() => apply([{ voucherId: r.id, amount: 400.01 }]))).rejects.toMatchObject({ status: 409 }); // more than the advance
      await expect(attempt(() => apply([{ voucherId: r.id, amount: 300 }]))).rejects.toMatchObject({ status: 409 }); // more than the invoice owes
      await expect(attempt(() => apply([{ voucherId: 999999999, amount: 10 }]))).rejects.toMatchObject({ status: 409 });
      await expect(attempt(() => apply([]))).rejects.toMatchObject({ status: 400 });
      expect(await apply([{ voucherId: r.id, amount: 250 }])).toMatchObject({ applied: "250.00" });
      expect((await bs.openAdvances(tx, key))[0].available).toBe("150.00");
      expect((await open(tx, w, true)).map((d) => [d.id, d.outstanding])).toEqual([[a, "0.00"], [b, "0.00"]]);
      const apps = await bs.applicationsOf(tx, { kind: "SALES_INVOICE", documentId: b });
      expect(apps.map((x) => x.amount)).toEqual(["250.00"]);
      await expect(attempt(() => bs.undoApplicationFor(ACTOR, { companyId: w.companyId, id: apps[0].id, reason: "x" }, { tx }))).rejects.toMatchObject({ status: 400 });
      await tx.execute(sql`savepoint u`);
      await expect(tx.execute(sql`delete from "AdvanceApplication" where id = ${apps[0].id}`)).rejects.toThrow(); // the database wants a reason
      await tx.execute(sql`rollback to savepoint u`);
      await bs.undoApplicationFor(ACTOR, { companyId: w.companyId, id: apps[0].id, reason: "Applied to the wrong invoice" }, { tx });
      expect((await open(tx, w)).map((d) => [d.id, d.outstanding])).toEqual([[b, "250.00"]]);
      expect((await bs.openAdvances(tx, key))[0].available).toBe("400.00");
    });
  });

  it("reversing the receipt takes the advance away from the invoice it was applied to", async () => {
    await run(async (tx, w) => {
      const r = await cb.createVoucher(receipt(w, 200, []), ACTOR, { tx, post: true });
      const b = await postedInvoice(tx, w, 150);
      await bs.applyAdvancesFor(ACTOR, { companyId: w.companyId, kind: "SALES_INVOICE", documentId: b, date: "2025-12-05", items: [{ voucherId: r.id, amount: 150 }] }, { tx });
      expect(await open(tx, w)).toHaveLength(0);
      await cb.reverseVoucher(r.id, w.companyId, ACTOR, { tx, date: "2025-12-06", reason: "Wrong customer" });
      expect((await open(tx, w)).map((d) => d.outstanding)).toEqual(["150.00"]);
      expect(await bs.openAdvances(tx, { companyId: w.companyId, kind: "SALES_INVOICE", generalLedgerId: w.customerGLId })).toHaveLength(0);
    });
  });

  it("vendor advances: a payment with no bill settled is an advance on the vendor ledger", async () => {
    await run(async (tx, w) => {
      const pay = await cb.createVoucher({ companyId: w.companyId, branchId: w.branchId, voucherDate: "2025-11-01", fiscalYear: "2082/83", cashBankLedgerId: w.cashGLId,
        lines: [{ generalLedgerId: w.otherCustomerGLId, payment: 700 }], settlements: [] }, ACTOR, { tx, post: true });
      const key = { companyId: w.companyId, kind: "PURCHASE_BILL" as const, generalLedgerId: w.otherCustomerGLId };
      expect(await bs.openAdvances(tx, key)).toEqual([expect.objectContaining({ voucherId: pay.id, available: "700.00" })]);
      expect(await bs.advanceTotal(tx, key)).toEqual({ count: 1, total: "700.00" });
      // a payment is never a customer advance
      expect(await bs.openAdvances(tx, { ...key, kind: "SALES_INVOICE" })).toHaveLength(0);
    });
  });

  it("ageing: buckets by days past due, per customer, with advances beside and payments taken off", async () => {
    await run(async (tx, w) => {
      const old = await postedInvoice(tx, w, 100, w.customerGLId, "2025-10-10");   // 41 days late on 2025-11-20
      await postedInvoice(tx, w, 40, w.customerGLId, "2025-11-15");                // 5 days late
      await postedInvoice(tx, w, 30, w.customerGLId, "2025-12-01");                // not due yet
      await postedInvoice(tx, w, 900, w.otherCustomerGLId, "2025-07-20");          // 123 days late
      await cb.createVoucher(receipt(w, 160, [{ kind: "SALES_INVOICE", documentId: old, amount: 60 }]), ACTOR, { tx, post: true }); // 60 settled, 100 advance
      await cb.createVoucher(receipt(w, 500, [], {}, w.otherCustomerGLId), ACTOR, { tx, post: true }); // a customer paid more than they owe: net is negative
      const r = await bs.ageingReport(tx, { companyId: w.companyId, kind: "SALES_INVOICE", asOf: "2025-11-20" });
      const mine = r.rows.find((x) => x.generalLedgerId === w.customerGLId)!, other = r.rows.find((x) => x.generalLedgerId === w.otherCustomerGLId)!;
      expect([mine.current, mine.d1_30, mine.d31_60, mine.d61_90, mine.d90]).toEqual(["30.00", "40.00", "40.00", "0.00", "0.00"]);
      expect([mine.total, mine.advance, mine.net, mine.bills]).toEqual(["110.00", "100.00", "10.00", 3]);
      expect([other.d90, other.total, other.advance, other.net]).toEqual(["900.00", "900.00", "500.00", "400.00"]);
      expect(r.totals).toMatchObject({ total: "1010.00", advance: "600.00", net: "410.00", d90: "900.00", bills: 4 });
      const o = await bs.outstandingReport(tx, { companyId: w.companyId, kind: "SALES_INVOICE", asOf: "2025-11-20" });
      expect(o.parties.find((x) => x.generalLedgerId === w.customerGLId)!.bills.map((b) => [b.outstanding, b.days])).toEqual([["40.00", 41], ["40.00", 5], ["30.00", 0]]);
      expect(o.totals).toEqual({ total: "1010.00", advance: "600.00", net: "410.00", bills: 4 });
      await expect(bs.ageingReport(tx, { companyId: w.companyId, kind: "SALES_INVOICE", asOf: "20-11-2025" })).rejects.toMatchObject({ status: 400 });
    });
  });

  it("opening bills: listed as outstanding, settled by a receipt, and no longer counted as advance", async () => {
    await run(async (tx, w) => {
      const ob = await import("../server/services/openingBill");
      const input = { companyId: w.companyId, branchId: w.branchId, generalLedgerId: w.customerGLId, kind: "SALES_INVOICE" as const, billNumber: "OLD-1", billDate: "2025-05-01", amount: "50000" };
      const { id } = await ob.addOpeningBill(input, ACTOR, { tx });
      await expect(ob.addOpeningBill(input, ACTOR, { tx })).rejects.toMatchObject({ status: 409 });
      await expect(ob.addOpeningBill({ ...input, billNumber: "OLD-2", generalLedgerId: w.cashGLId }, ACTOR, { tx })).rejects.toMatchObject({ status: 400 });
      expect((await open(tx, w)).map((d) => [d.kind, d.number, d.outstanding])).toEqual([["OPENING_BILL", "OLD-1", "50000.00"]]);
      await expect(cb.createVoucher(receipt(w, 60000, [{ kind: "OPENING_BILL", documentId: id, amount: 50001 }]), ACTOR, { tx })).rejects.toMatchObject({ status: 409 });
      const v = await cb.createVoucher(receipt(w, 20000, [{ kind: "OPENING_BILL", documentId: id, amount: 20000 }]), ACTOR, { tx, post: true });
      expect((await open(tx, w)).map((d) => d.outstanding)).toEqual(["30000.00"]);
      expect(await bs.openAdvances(tx, { companyId: w.companyId, kind: "SALES_INVOICE", generalLedgerId: w.customerGLId })).toEqual([]);
      expect((await bs.settlementsOf(tx, v.id)).map((s) => [s.kind, s.number, s.amount])).toEqual([["OPENING_BILL", "OLD-1", "20000.00"]]);
      const r = await bs.outstandingReport(tx, { companyId: w.companyId, kind: "SALES_INVOICE", asOf: "2025-11-20" });
      expect(r.totals).toMatchObject({ total: "30000.00", advance: "0.00", net: "30000.00", bills: 1 });
      expect(r.parties[0].bills[0].days).toBe(203);
      await expect(ob.removeOpeningBill({ companyId: w.companyId, id }, ACTOR, { tx })).rejects.toMatchObject({ status: 409 });
      expect((await ob.listOpeningBills(tx, { companyId: w.companyId, kind: "SALES_INVOICE", generalLedgerId: w.customerGLId })).rows[0].used).toBe(true);
    });
  });

  it("a Journal voucher can settle invoices too (credit on the customer), and reversing it releases them", async () => {
    await run(async (tx, w) => {
      const a = await postedInvoice(tx, w, 100);
      const rebate = w.rebateGLId;
      const draft = (extra: any = {}) => ({ companyId: w.companyId, branchId: w.branchId, voucherDate: "2025-11-02", fiscalYear: "2082/83",
        lines: [{ generalLedgerId: rebate, debit: 30 }, { generalLedgerId: w.customerGLId, credit: 30 }], ...extra });
      const attempt = async (fn: () => Promise<unknown>) => { await tx.execute(sql`savepoint s`); try { await fn(); } catch (e) { await tx.execute(sql`rollback to savepoint s`); throw e; } };
      await expect(attempt(() => jv.saveJournalVoucher(draft({ settlements: [{ kind: "SALES_INVOICE", documentId: a, amount: 31 }] }), ACTOR, { tx }))).rejects.toMatchObject({ status: 409 }); // more than credited
      await expect(attempt(() => jv.saveJournalVoucher(draft({ settlements: [{ kind: "PURCHASE_BILL", documentId: a, amount: 10 }] }), ACTOR, { tx }))).rejects.toMatchObject({ status: 404 });
      const saved = await jv.saveJournalVoucher(draft({ settlements: [{ kind: "SALES_INVOICE", documentId: a, amount: 30 }] }), ACTOR, { tx });
      expect((await open(tx, w)).map((d) => d.outstanding)).toEqual(["100.00"]); // a draft settles nothing
      await jv.postJournalVoucher(saved.id, w.companyId, ACTOR, { tx });
      expect((await open(tx, w)).map((d) => d.outstanding)).toEqual(["70.00"]);
      expect((await bs.settlementsOf(tx, saved.id, "JOURNAL")).map((x) => x.amount)).toEqual(["30.00"]);
      await expect(attempt(() => jv.saveJournalVoucher({ ...draft(), id: saved.id }, ACTOR, { tx, reason: "fix" }))).rejects.toMatchObject({ status: 409 }); // frozen once posted
      await tx.execute(sql`savepoint f`);
      await expect(tx.execute(sql`delete from "BillSettlement" where "journalVoucherId" = ${saved.id}`)).rejects.toThrow(); // the database wants a reason
      await tx.execute(sql`rollback to savepoint f`);
      await jv.reverseJournalVoucher(saved.id, w.companyId, ACTOR, { tx, date: "2025-11-05", reason: "Rebate cancelled" });
      expect((await open(tx, w)).map((d) => d.outstanding)).toEqual(["100.00"]);
    });
  });
});
