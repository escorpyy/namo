import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DB_READY, seededContext, startApi, uniq, type Res } from "./helpers";
import { adToBs } from "../src/lib/nepaliDate";
import { fyMonth, fyOf, parseBs } from "../shared/depreciation";

describe.skipIf(!DB_READY)("fixed asset register (API)", () => {
  let call: (m: string, p: string, b?: unknown) => Promise<Res>;
  let close: () => Promise<void>;
  let companyId = 0, branchId = 0, ledgers: any[] = [];
  let start = "", end = "", fy = 0;

  beforeAll(async () => {
    ({ call, close } = await startApi());
    ({ companyId } = await seededContext(call));
    const { db } = await import("../server/db");
    const S = await import("../server/db/schema");
    const { eq } = await import("drizzle-orm");
    ledgers = await db.select().from(S.generalLedger).where(eq(S.generalLedger.companyId, companyId));
    branchId = (await db.select().from(S.branch).where(eq(S.branch.companyId, companyId)))[0].id;
    const [year] = await db.select().from(S.fiscalYear).where(eq(S.fiscalYear.companyId, companyId));
    start = new Date(new Date(year.startDate).getTime() + 2 * 86_400_000).toISOString().slice(0, 10);
    end = new Date(year.endDate).toISOString().slice(0, 10);
    fy = fyOf(parseBs(adToBs(start)!));
  });
  afterAll(async () => { await close?.(); });

  const gl = (code: string) => ledgers.find((l) => l.code === code).id;
  const body = (extra: Record<string, unknown> = {}) => ({
    companyId, branchId, name: `Laptop ${uniq()}`, pool: "B", acquiredDate: start, startDate: start, cost: "120000", method: "STRAIGHT_LINE", lifeMonths: 60,
    assetGLId: gl("GL061"), accumulatedGLId: gl("GL061"), expenseGLId: gl("GL062"), ...extra,
  });
  const list = async (month: number) => (await call("GET", `/api/fixed-assets?companyId=${companyId}&branchId=${branchId}&fy=${fy}&month=${month}`)).body;

  it("posts depreciation once, locks what it was worked out from, and reverses", async () => {
    const made = await call("POST", "/api/fixed-assets", body());
    expect(made.status, made.body.message).toBe(201);
    const row = async (month: number) => (await list(month)).rows.find((r: any) => r.id === made.body.id);
    expect([(await row(3)).due, (await row(3)).yearDepreciation]).toEqual(["6000.00", "24000.00"]);

    const run = (month: number) => call("POST", "/api/fixed-assets/runs", { companyId, branchId, fy, month, date: end });
    const posted = await run(3);
    expect(posted.status, posted.body.message).toBe(201);
    expect([(await row(3)).posted, (await row(3)).due, (await row(5)).due]).toEqual(["6000.00", "0.00", "4000.00"]);
    expect((await run(3)).status).toBe(409);

    expect((await call("PUT", `/api/fixed-assets/${made.body.id}`, body({ cost: "90000" }))).body.message).toMatch(/already posted/);
    expect((await call("DELETE", `/api/fixed-assets/${made.body.id}?companyId=${companyId}`)).status).toBe(409);
    expect((await call("POST", `/api/fixed-assets/${made.body.id}/dispose`, { companyId, date: start, proceeds: "1" })).body.message).toMatch(/Reverse those runs/);

    // the voucher belongs to the register: the Journal Voucher screen cannot reverse it
    const runs = (await list(3)).runs;
    const owned = runs.find((r: any) => r.id === posted.body.id);
    const jv = (await call("GET", `/api/journal-vouchers?companyId=${companyId}&search=${owned.voucherNumber}`)).body;
    expect(JSON.stringify(jv)).not.toContain(owned.voucherNumber);

    const undone = await call("POST", `/api/fixed-assets/runs/${posted.body.id}/reverse`, { companyId });
    expect(undone.status, undone.body.message).toBe(200);
    expect((await row(3)).due).toBe("6000.00");
  });

  it("puts the asset in its tax pool with the stated opening base and repairs", async () => {
    const before = (await call("GET", `/api/fixed-assets/tax?companyId=${companyId}&fy=${fy}`)).body.pools.find((p: any) => p.pool === "C");
    await call("POST", "/api/fixed-assets", body({ pool: "C", cost: "600000" }));
    expect((await call("PUT", "/api/fixed-assets/tax", { companyId, fy, pool: "C", openingBase: "400000", repair: "100000" })).status).toBe(200);
    const c = (await call("GET", `/api/fixed-assets/tax?companyId=${companyId}&fy=${fy}`)).body.pools.find((p: any) => p.pool === "C");
    expect(fyMonth(parseBs(adToBs(start)!))).toBe(1);
    const added = Number(c.cost3) - Number(before.cost3);
    expect(added).toBe(600000);
    expect(Number(c.base)).toBe(400000 + Number(c.absorbed));
    expect(Number(c.depreciation)).toBeCloseTo(Number(c.base) * 0.2, 2);
    expect(Number(c.repairAllowed)).toBeCloseTo(Math.min(100000, Number(c.base) * 0.07), 2);
  });
});
