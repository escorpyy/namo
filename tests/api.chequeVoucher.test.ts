import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DB_READY, seededContext, startApi, uniq, type Res } from "./helpers";
import { dueText, fillTemplate, waNumber } from "../shared/cheque";

describe("cheque helpers", () => {
  it("words due dates, fills templates and formats a WhatsApp number", () => {
    expect([dueText("2026-01-06", "2026-01-01"), dueText("2025-12-29", "2026-01-01"), dueText("2026-01-01", "2026-01-01")]).toEqual(["Due in 5", "Overdue 3", "Due today"]);
    expect(fillTemplate("{party} owes {amount} {unknown}", { party: "RAM", amount: "100.00" })).toBe("RAM owes 100.00 {unknown}");
    expect([waNumber("984-1234567"), waNumber("+977 9841234567"), waNumber("01-4412345")]).toEqual(["9779841234567", "9779841234567", ""]);
  });
});

describe.skipIf(!DB_READY)("cheque register and vouchers (API)", () => {
  let call: (m: string, p: string, b?: unknown) => Promise<Res>;
  let close: () => Promise<void>;
  let companyId = 0, branchId = 0, bankId = 0, partyId = 0, feeLedgerId = 0, bankSubLedgerId = 0;
  let db: any, S: any, orm: any;
  let day = ""; // inside the seeded fiscal year

  beforeAll(async () => {
    ({ call, close } = await startApi());
    ({ companyId } = await seededContext(call));
    ({ db } = await import("../server/db"));
    S = await import("../server/db/schema");
    orm = await import("drizzle-orm");
    const ledgers = await db.select().from(S.generalLedger).where(orm.eq(S.generalLedger.companyId, companyId));
    bankId = ledgers.find((l: any) => l.isCashOrBank && !l.postsToCashBook).id;
    feeLedgerId = ledgers.find((l: any) => l.code === "GL030").id; // an expense ledger
    branchId = (await db.select().from(S.branch).where(orm.eq(S.branch.companyId, companyId)))[0].id;
    partyId = (await db.select().from(S.party).where(orm.eq(S.party.companyId, companyId)))[0].id;
    const [fy] = await db.select().from(S.fiscalYear).where(orm.eq(S.fiscalYear.companyId, companyId));
    day = new Date(new Date(fy.startDate).getTime() + 30 * 86_400_000).toISOString().slice(0, 10);
    bankSubLedgerId = (await db.select().from(S.subLedger).where(orm.eq(S.subLedger.generalLedgerId, bankId)))[0]?.id ?? 0;
    await db.delete(S.bankSetting).where(orm.eq(S.bankSetting.bankLedgerId, bankId));
    await db.insert(S.bankSetting).values({ companyId, code: `B${uniq()}`.slice(0, 10), bankLedgerId: bankId, feeLedgerId, minimumBalance: "500" });
  });
  afterAll(async () => { await close?.(); });

  const add = async (direction: "ISSUED" | "RECEIVED", extra: Record<string, unknown> = {}) => {
    const r = await call("POST", "/api/cheques", { companyId, branchId, direction, partyId, bankLedgerId: direction === "ISSUED" ? bankId : null,
      chequeNumber: `V${uniq()}`, chequeDate: day, entryDate: day, amount: "1000", ...extra });
    expect(r.status, r.body.message).toBe(201);
    return r.body.id as number;
  };
  const mark = (id: number, status: string, extra: Record<string, unknown> = {}) => call("POST", `/api/cheques/${id}/status`, { companyId, status, date: day, bankSubLedgerId: bankSubLedgerId || null, ...extra });
  const list = async (direction: string) => (await call("GET", `/api/cheques?companyId=${companyId}&branchId=${branchId}&direction=${direction}`)).body;
  const voucherOf = async (id: number) => (await db.select().from(S.cheque).where(orm.eq(S.cheque.id, id)))[0].voucherId as number | null;
  const linesOf = async (voucherId: number) => db.select().from(S.cashBankVoucherLine).where(orm.eq(S.cashBankVoucherLine.cashBankVoucherId, voucherId));

  it("makes a draft voucher with the fee when an issued cheque clears, and deletes the draft when it bounces", async () => {
    // the free-money figure needs a fiscal year that covers today
    const now = Date.now(), [year] = await db.insert(S.fiscalYear).values({ companyId, code: `T${uniq()}`.slice(0, 15), startDate: new Date(now - 5 * 86_400_000), endDate: new Date(now + 5 * 86_400_000) }).returning();
    const id = await add("ISSUED", { fee: "10", instrument: "IPS" });
    // with several accounts under the bank ledger, the voucher waits until one is named
    if ((await db.select().from(S.subLedger).where(orm.eq(S.subLedger.generalLedgerId, bankId))).length > 1) {
      const other = await add("ISSUED");
      expect((await mark(other, "CLEARED", { bankSubLedgerId: null })).body.notice).toMatch(/needs a sub-ledger/);
    }
    const cleared = await mark(id, "CLEARED");
    expect(cleared.body.notice).toMatch(/Draft voucher CBV-/);
    const voucherId = (await voucherOf(id))!;
    const lines = await linesOf(voucherId);
    expect(lines.filter((l: any) => !l.isCashBankLine).map((l: any) => Number(l.debit)).sort((a: number, b: number) => a - b)).toEqual([10, 1000]);
    expect(Number(lines.find((l: any) => l.isCashBankLine).credit)).toBe(1010);
    // a draft has not reached the ledger, so its money is still counted as owed
    const before = (await list("ISSUED")).positions.find((p: any) => p.bankLedgerId === bankId);
    expect(Number(before.pending)).toBeGreaterThanOrEqual(1010);
    await db.delete(S.fiscalYear).where(orm.eq(S.fiscalYear.id, year.id));
    expect((await mark(id, "BOUNCED")).body.notice).toMatch(/deleted/);
    expect(await voucherOf(id)).toBeNull();
    expect(await db.select().from(S.cashBankVoucher).where(orm.eq(S.cashBankVoucher.id, voucherId))).toEqual([]);
  });

  it("reverses a posted voucher when a received cheque bounces", async () => {
    const id = await add("RECEIVED", { drawerBank: "nabil bank", issuerType: "F" });
    expect((await mark(id, "CLEARED")).body.notice).toMatch(/choose the bank/);
    await mark(id, "PENDING");
    expect((await mark(id, "CLEARED", { bankLedgerId: bankId })).body.notice).toMatch(/Draft voucher/);
    const voucherId = (await voucherOf(id))!;
    const posted = await call("POST", `/api/cash-bank-vouchers/${voucherId}/post?companyId=${companyId}`, {});
    expect(posted.status, posted.body.message).toBe(200);
    expect((await mark(id, "BOUNCED")).body.notice).toMatch(/reversed/);
    expect(await db.select().from(S.cashBankVoucher).where(orm.eq(S.cashBankVoucher.reversalOfId, voucherId))).toHaveLength(1);
  });

  it("saves the party's bank once, and records a follow-up", async () => {
    const bank = `TEST BANK ${uniq()}`.toUpperCase();
    const id = await add("RECEIVED", { drawerBank: bank, issuerType: "I", issuerName: "Sita" });
    await add("RECEIVED", { drawerBank: bank.toLowerCase() });
    const saved = await db.select().from(S.partyBank).where(orm.eq(S.partyBank.bankName, bank));
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ partyId, holderType: "I", accountName: "Sita" });
    const r = await call("POST", `/api/cheques/${id}/follow-up`, { companyId, response: "Will pay Friday", nextDate: day });
    expect(r.status, r.body.message).toBe(200);
    expect((await list("RECEIVED")).rows.find((x: any) => x.id === id)).toMatchObject({ followUp: "Will pay Friday", nextFollowUpDate: day, status: "PENDING" });
  });
});
