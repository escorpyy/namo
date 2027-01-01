import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { DB_READY, signInCookie } from "./helpers";

describe.skipIf(!DB_READY)("access control", () => {
  let server: Server, base = "", cookie = "", userId = 0, coA = 0, coB = 0;
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", Cookie: cookie }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  let grant: (role: "ADMIN" | "ACCOUNTANT" | "VIEWER") => Promise<unknown>;

  beforeAll(async () => {
    const { app } = await import("../server/app");
    const { db } = await import("../server/db");
    const S = await import("../server/db/schema");
    const { eq } = await import("drizzle-orm");
    server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    cookie = await signInCookie(base, false);
    userId = Number((await call("GET", "/api/auth/get-session")).body.user.id);
    [coA, coB] = (await db.select({ id: S.company.id }).from(S.company).orderBy(S.company.id)).map((c) => c.id);
    grant = async (role) => {
      await db.delete(S.userCompanyAccess).where(eq(S.userCompanyAccess.userId, userId));
      await db.insert(S.userCompanyAccess).values({ userId, companyId: coA, role });
    };
  });
  afterAll(async () => { await new Promise((r) => server?.close(r)); });

  it("shows nothing before access is given", async () => {
    expect((await call("GET", "/api/context")).status).toBe(403);
    expect((await call("GET", `/api/masters/branches?companyId=${coA}`)).status).toBe(403);
  });
  it("a viewer reads their own company only, and changes nothing", async () => {
    await grant("VIEWER");
    expect((await call("GET", "/api/context")).body.companies.map((c: any) => c.id)).toEqual([coA]);
    expect((await call("GET", "/api/masters/companies")).body.map((c: any) => c.id)).toEqual([coA]);
    expect((await call("GET", `/api/masters/branches?companyId=${coA}`)).status).toBe(200);
    expect((await call("GET", `/api/masters/branches?companyId=${coB}`)).status).toBe(403);
    expect((await call("POST", `/api/masters/agents?companyId=${coA}`, { code: "X", name: "X" })).status).toBe(403);
    expect((await call("POST", "/api/journal-vouchers", { companyId: coA })).status).toBe(403);
  });
  it("lets numbering checks through by branch, for the user's own company only", async () => {
    await grant("VIEWER");
    const { db } = await import("../server/db");
    const S = await import("../server/db/schema");
    const branches = await db.select().from(S.branch);
    const of = (c: number) => branches.find((b) => b.companyId === c)!.id;
    const check = (branchId: number) => call("GET", `/api/number-series/check?documentType=JOURNAL_VOUCHER&fiscalYear=x&number=1&branchId=${branchId}`);
    expect((await check(of(coA))).status).not.toBe(403);
    expect((await check(of(coB))).status).toBe(403);
    expect((await call("GET", "/api/copy-masters/kinds")).status).toBe(200);
  });
  it("keeps a one-branch user inside that branch", async () => {
    const { db } = await import("../server/db");
    const S = await import("../server/db/schema");
    const { eq } = await import("drizzle-orm");
    const [branch] = await db.select().from(S.branch).where(eq(S.branch.companyId, coA));
    await db.delete(S.userCompanyAccess).where(eq(S.userCompanyAccess.userId, userId));
    await db.insert(S.userCompanyAccess).values({ userId, companyId: coA, branchId: branch.id, role: "ACCOUNTANT" });
    const status = async (path: string) => (await call("GET", `/api${path}${path.includes("?") ? "&" : "?"}companyId=${coA}`)).status;
    const own = `branchId=${branch.id}`;
    for (const path of ["/audit", `/audit?${own}`, "/cash-bank-vouchers/advances/applications", "/purchase/bills"])
      expect(await status(path), path).toBe(403);
    for (const path of [`/purchase/bills?${own}`, `/sales/invoices?${own}`, "/vat-registers?from=2026-01-01&to=2026-01-31", "/cash-bank-vouchers/ageing?kind=SALES_INVOICE", "/masters/agents", "/journal-vouchers/lookups", "/code-rules"])
      expect(await status(path), path).not.toBe(403);
    await grant("ACCOUNTANT"); // every branch
    expect(await status("/audit")).not.toBe(403);
  });
  it("cannot reach another company by leaving the company out or naming two", async () => {
    await grant("ADMIN");
    expect((await call("DELETE", "/api/masters/agents/1")).status).toBe(403);
    expect((await call("GET", "/api/day-book")).status).toBe(403);
    expect((await call("POST", `/api/journal-vouchers?companyId=${coA}`, { companyId: coB })).status).toBe(403);
    expect((await call("POST", "/api/copy-masters", { sourceCompanyId: coB, targetCompanyId: coA })).status).toBe(403);
  });
  it("keeps a branch user inside their branch", async () => {
    const { db } = await import("../server/db");
    const S = await import("../server/db/schema");
    const { eq } = await import("drizzle-orm");
    const [own] = await db.select().from(S.branch).where(eq(S.branch.companyId, coA));
    const [other] = await db.insert(S.branch).values({ companyId: coA, code: `B${Date.now() % 100000}`, name: `Other ${Date.now()}` }).returning();
    const [voucher] = await db.insert(S.journalVoucher)
      .values({ companyId: coA, branchId: other.id, voucherNumber: `T${Date.now()}`, voucherDate: new Date(), fiscalYear: "x" }).returning();
    await db.delete(S.userCompanyAccess).where(eq(S.userCompanyAccess.userId, userId));
    await db.insert(S.userCompanyAccess).values({ userId, companyId: coA, branchId: own.id, role: "ACCOUNTANT" });
    try {
      // one allowed branch in the address must not carry a different one in the body
      expect((await call("POST", `/api/journal-vouchers?branchId=${own.id}`, { companyId: coA, branchId: other.id })).status).toBe(403);
      // another branch's record, asked for by id
      expect((await call("GET", `/api/journal-vouchers/${voucher.id}?companyId=${coA}`)).status).toBe(403);
      expect((await call("DELETE", `/api/journal-vouchers/${voucher.id}?companyId=${coA}`)).status).toBe(403);
    } finally {
      await db.delete(S.journalVoucher).where(eq(S.journalVoucher.id, voucher.id));
      await db.delete(S.branch).where(eq(S.branch.id, other.id));
    }
  });
  it("keeps user accounts and companies for the owner", async () => {
    await grant("ADMIN");
    for (const [method, path] of [["GET", "/api/masters/users"], ["POST", "/api/masters/users"], ["GET", "/api/companies/trash"], ["DELETE", `/api/companies/${coA}/permanent`], ["POST", "/api/account/password"]])
      expect((await call(method, path, method === "GET" ? undefined : {})).status, `${method} ${path}`).toBe(403);
  });
});
