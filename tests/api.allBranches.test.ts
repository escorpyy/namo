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
  it("ageing and outstanding can be narrowed to one branch", async () => {
    for (const report of ["ageing", "outstanding"]) {
      const r = await call("GET", `/api/cash-bank-vouchers/${report}?companyId=${companyId}&kind=SALES_INVOICE&branchId=${branches[0]}`);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    }
  });
});
