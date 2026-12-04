import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { DB_READY, seededContext, startApi, type Res } from "./helpers";

// The closing voucher belongs to the year-end close: the Journal Voucher screen neither lists nor changes it, reopening the year still
// reverses it, and the Day Book shows both vouchers as "Year-end close".
describe.skipIf(!DB_READY)("year-end close vouchers", () => {
  let call: (m: string, p: string, b?: unknown) => Promise<Res>;
  let close: () => Promise<void>;
  beforeAll(async () => { ({ call, close } = await startApi()); });
  afterAll(async () => { await close(); });

  it("locks the closing voucher, still reopens the year, and lists both in the Day Book only", async () => {
    const { companyId, branchId } = await seededContext(call);
    const { db } = await import("../server/db");
    const { inActorTx } = await import("../server/services/purchase/common");
    const lk = (await call("GET", `/api/journal-vouchers/lookups?companyId=${companyId}`)).body;
    const fy = lk.fiscalYears.find((y: any) => y.isCurrent) ?? lk.fiscalYears[0];
    const code = encodeURIComponent(fy.code);
    // GL Setup bars some ledgers from journal vouchers: take the first revenue ledger that accepts one
    const ledgersOf = async (type: string) => (await db.execute(sql`select g.id from "GeneralLedger" g join "AccountGroup" a on a.id = g."accountGroupId"
      where g."companyId" = ${companyId} and a.type = ${type} and g."isActive" and not g."requiresSubLedger" and not g."isCashOrBank" order by g.code`)) as any[];
    let made: Res = { status: 0, body: null };
    for (const income of await ledgersOf("REVENUE")) {
      for (const other of await ledgersOf("ASSET")) {
        made = await call("POST", "/api/journal-vouchers", { companyId, branchId, voucherDate: fy.startDate, remarks: "income for close test",
          lines: [{ generalLedgerId: other.id, debit: "50.00" }, { generalLedgerId: income.id, credit: "50.00" }] });
        if (made.status === 201) break;
      }
      if (made.status === 201) break;
    }
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect((await call("POST", `/api/journal-vouchers/${made.body.result.id}/post?companyId=${companyId}`, {})).status).toBe(200);

    // the demo GL Setup bars journal vouchers on some P&L ledgers, which also stops the year-end close: allow them for this test only
    const barred = (await db.execute(sql`select id from "GeneralLedgerSetup" where "companyId" = ${companyId} and not "allowJournal"`)) as any[];
    const allow = (value: boolean) => inActorTx({ userId: null, reason: "year-end close test" }, undefined, async (tx) => {
      for (const r of barred) await tx.execute(sql`update "GeneralLedgerSetup" set "allowJournal" = ${value} where id = ${r.id}`);
    });
    await allow(true);

    const closed = await call("POST", "/api/year-end-close/close", { companyId, fiscalYear: fy.code });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    const status = (await call("GET", `/api/year-end-close/status/${code}?companyId=${companyId}`)).body;
    const closing = status.vouchers.find((v: any) => v.branchId === branchId).journalVoucherId;
    const doc = (await call("GET", `/api/journal-vouchers/${closing}?companyId=${companyId}`)).body;
    expect(doc).toMatchObject({ source: `Year-end close ${fy.code}`, editable: false, deletable: false, reversible: false });

    const reopened = await call("POST", `/api/year-end-close/reopen/${code}`, { companyId, reason: "test reopen" });
    expect(reopened.status, JSON.stringify(reopened.body)).toBe(200);
    // after reopening, the closed-year guard is gone; the ownership guard still protects the voucher
    const again = await call("POST", `/api/journal-vouchers/${closing}/reverse?companyId=${companyId}`, { reason: "try" });
    expect(again.status).toBe(409);
    expect(again.body.message).toMatch(/made by Year-end close/);

    const listed = (await call("GET", `/api/journal-vouchers?companyId=${companyId}&branchId=${branchId}&limit=1000`)).body.rows.map((r: any) => r.id);
    expect(listed).toContain(made.body.result.id);
    expect(listed).not.toContain(closing);
    const book = (await call("GET", `/api/day-book?companyId=${companyId}&branchId=${branchId}&fiscalYear=${code}&from=${fy.startDate}&to=${fy.endDate}&type=YEAR_END`)).body;
    expect(book.rows.map((r: any) => r.voucherId)).toContain(closing);
    expect(book.total).toBeGreaterThanOrEqual(2); // the closing voucher and its reversal
    expect(book.rows.every((r: any) => !listed.includes(r.voucherId))).toBe(true);
    await allow(false);
  });
});
