import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DB_READY, seededContext, startApi, type Res } from "./helpers";

describe.skipIf(!DB_READY)("all-branch reports", () => {
  let call: (m: string, p: string, b?: unknown) => Promise<Res>;
  let close: () => Promise<void>;
  let companyId = 0, code = "", from = "", to = "";
  let branches: number[] = [];

  beforeAll(async () => {
    ({ call, close } = await startApi());
    ({ companyId } = await seededContext(call));
    const { db } = await import("../server/db");
    const S = await import("../server/db/schema");
    const { eq } = await import("drizzle-orm");
    branches = (await db.select().from(S.branch).where(eq(S.branch.companyId, companyId))).map((b) => b.id);
    const [y] = await db.select().from(S.fiscalYear).where(eq(S.fiscalYear.companyId, companyId));
    code = y.code;
    from = new Date(y.startDate).toISOString().slice(0, 10);
    to = new Date(y.endDate).toISOString().slice(0, 10);
  });
  afterAll(async () => { await close?.(); });

  it("the combined trial balance is the branches added up", async () => {
    const totals = async (branchId: number | "all") => {
      const r = await call("GET", `/api/financial-reports/trial-balance?companyId=${companyId}&branchId=${branchId}&fiscalYear=${code}&from=${from}&to=${to}`);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body.totals;
    };
    const all = await totals("all"), each = [];
    for (const id of branches) each.push(await totals(id));
    for (const k of ["opening", "debit", "credit", "closing"]) {
      expect(Number(all[k]), k).toBeCloseTo(each.reduce((t, x) => t + Number(x[k]), 0), 2);
    }
  });
  it("day book and ledger over all branches hold every branch's entries", async () => {
    const get = async (path: string, branchId: number | "all") => {
      const r = await call("GET", `/api/${path}?companyId=${companyId}&branchId=${branchId}&fiscalYear=${code}&from=${from}&to=${to}`);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body;
    };
    for (const path of ["day-book", "ledger-report"]) {
      const all = await get(path, "all");
      let total = 0;
      for (const id of branches) total += Number((await get(path, id)).total);
      // The day book counts vouchers, which belong to one branch each. Ledger rows can merge across branches.
      if (path === "day-book") expect(all.total).toBe(total);
      else expect(Number(all.total)).toBeLessThanOrEqual(total);
    }
  });
  it("combined financial rows are each ledger's branches added up", async () => {
    const { db } = await import("../server/db");
    const { financialReportRows } = await import("../server/services/financialReportRows");
    const read = (branchId: number | number[]) => financialReportRows(db, { companyId, branchId, fiscalYear: code, start: from, end: to, kind: "trial-balance" });
    const all = await read(branches), each = (await Promise.all(branches.map(read))).flat();
    for (const row of all) {
      const sum = each.filter((r) => r.generalLedgerId === row.generalLedgerId).reduce((t, r) => t + Number(r.closing), 0);
      expect(Number(row.closing), row.code).toBeCloseTo(sum, 2);
    }
  });
  it("registers and VAT accept all branches", async () => {
    const base = `companyId=${companyId}&branchId=all&fiscalYear=${code}&from=${from}&to=${to}`;
    for (const path of ["sales/invoices", "purchase/bills/register", "journal-vouchers/register", "cash-bank-vouchers/register", "vat-registers",
      "financial-notes/register?kind=DEBIT", "returns/register?kind=SALES", "financial-notes/register?kind=CREDIT", "returns/register?kind=PURCHASE"]) {
      const r = await call("GET", `/api/${path}${path.includes("?") ? "&" : "?"}${base}`);
      expect(r.status, `${path} ${JSON.stringify(r.body).slice(0, 200)}`).toBe(200);
    }
  });
  it("stock ledger, valuation and aging accept all branches", async () => {
    for (const path of [`ledger?from=${from}&to=${to}&valued=1`, `valuation?asOf=${to}`, `aging?asOf=${to}`]) {
      const r = await call("GET", `/api/stock/${path}&companyId=${companyId}&branchId=all`);
      expect(r.status, `${path} ${JSON.stringify(r.body).slice(0, 200)}`).toBe(200);
    }
  });
  it("cheques, fixed assets and BOM variance accept all branches", async () => {
    for (const path of ["cheques?direction=RECEIVED", "cheques?direction=ISSUED", "fixed-assets?fy=2083&month=1", `boms/variance?from=${from}&to=${to}`]) {
      const r = await call("GET", `/api/${path}&companyId=${companyId}&branchId=all`);
      expect(r.status, `${path} ${JSON.stringify(r.body).slice(0, 200)}`).toBe(200);
    }
  });
  it("ageing and outstanding can be narrowed to one branch", async () => {
    for (const report of ["ageing", "outstanding"]) {
      const r = await call("GET", `/api/cash-bank-vouchers/${report}?companyId=${companyId}&kind=SALES_INVOICE&branchId=${branches[0]}`);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    }
  });
});
