import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DB_READY, seededContext, startApi, uniq, type Res } from "./helpers";

describe.skipIf(!DB_READY)("cheque register (API)", () => {
  let call: (m: string, p: string, b?: unknown) => Promise<Res>;
  let close: () => Promise<void>;
  let companyId = 0;
  let body: Record<string, unknown>;

  beforeAll(async () => {
    ({ call, close } = await startApi());
    ({ companyId } = await seededContext(call));
    const { db } = await import("../server/db");
    const S = await import("../server/db/schema");
    const { and, eq } = await import("drizzle-orm");
    const [bank] = await db.select().from(S.generalLedger).where(and(eq(S.generalLedger.companyId, companyId),
      eq(S.generalLedger.isCashOrBank, true), eq(S.generalLedger.postsToCashBook, false)));
    const [branch] = await db.select().from(S.branch).where(eq(S.branch.companyId, companyId));
    const [party] = await db.select().from(S.party).where(eq(S.party.companyId, companyId));
    body = { companyId, branchId: branch.id, direction: "ISSUED", partyId: party.id, bankLedgerId: bank.id,
      chequeNumber: `T${uniq()}`, chequeDate: "2026-01-10", entryDate: "2026-01-01", amount: "1500.50" };
  });
  afterAll(async () => { await close?.(); });

  it("corrects the status date of an unpaid cheque", async () => {
    const made = await call("POST", "/api/cheques", { ...body, chequeNumber: `D${uniq()}` });
    const set = (date: string) => call("POST", `/api/cheques/${made.body.id}/status-date`, { companyId, date });
    expect((await set("2026-01-03")).status).toBe(200);
    const history = await call("GET", `/api/cheques/${made.body.id}/history?companyId=${companyId}`);
    expect(history.body.map((h: any) => h.eventDate)).toEqual(["2026-01-03"]);
  });

  it("adds, refuses a duplicate, follows the status rules and keeps history", async () => {
    const made = await call("POST", "/api/cheques", body);
    expect(made.status, made.body.message).toBe(201);
    expect((await call("POST", "/api/cheques", body)).status).toBe(409);
    const edited = await call("PUT", `/api/cheques/${made.body.id}`, { ...body, amount: "1600", instrument: "IPS", fee: "10" });
    expect(edited.status, edited.body.message).toBe(200);
    const { db } = await import("../server/db");
    const S = await import("../server/db/schema");
    const { eq } = await import("drizzle-orm");
    const [account] = await db.select().from(S.subLedger).where(eq(S.subLedger.generalLedgerId, body.bankLedgerId as number));
    const mark = (status: string, date: string) => call("POST", `/api/cheques/${made.body.id}/status`, { companyId, status, date, bankSubLedgerId: account?.id ?? null });
    expect((await mark("CLEARED", "2026-01-05")).status).toBe(400); // before the cheque date
    expect((await mark("DEPOSITED", "2026-01-11")).status).toBe(409); // not a status of an issued cheque
    const cleared = await mark("CLEARED", "2026-01-12");
    expect(cleared.status, cleared.body.message).toBe(200);
    const history = await call("GET", `/api/cheques/${made.body.id}/history?companyId=${companyId}`);
    expect(history.body.map((h: any) => h.status)).toEqual(["PENDING", "CLEARED"]);
    const list = await call("GET", `/api/cheques?companyId=${companyId}&branchId=${body.branchId}&direction=ISSUED`);
    const row = list.body.rows.find((r: any) => r.id === made.body.id);
    expect(row).toMatchObject({ status: "CLEARED", instrument: "IPS", paid: "1600.00" });
    expect((await call("PUT", `/api/cheques/${made.body.id}`, body)).status).toBe(409); // cleared cheques are not editable
  });
});

describe("cheque book leaves", () => {
  it("suggests the next leaf, keeps leading zeros and lists skipped ones", async () => {
    const { leaves } = await import("../shared/cheque");
    expect(leaves("0001", "0005", [])).toEqual({ next: "0001", skipped: [] });
    expect(leaves("0001", "0005", ["0001", "3", "IPS-9"])).toEqual({ next: "0004", skipped: ["0002"] });
    expect(leaves("1", "2", ["2"])).toEqual({ next: null, skipped: ["1"] });
  });
});
