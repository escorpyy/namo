import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DB_READY, seededContext, startApi, uniq, type Res } from "./helpers";

describe.skipIf(!DB_READY)("Bill of materials (API)", () => {
  let call: (m: string, p: string, b?: unknown) => Promise<Res>;
  let close: () => Promise<void>;
  let companyId = 0, made = 0, raw = 0;
  const ids: number[] = [];
  const tag = uniq();
  const body = (over: Record<string, unknown> = {}) => ({ companyId, productId: made, name: `A ${tag}`, outputQty: "10", lines: [{ productId: raw, qty: "2" }], ...over });
  const post = async (over: Record<string, unknown> = {}) => {
    const r = await call("POST", "/api/boms", body(over));
    if (r.status === 201) ids.push(r.body.id);
    return r;
  };

  beforeAll(async () => {
    ({ call, close } = await startApi());
    ({ companyId } = await seededContext(call));
    const products = (await call("GET", `/api/boms/products?companyId=${companyId}`)).body as any[];
    made = products.find((p) => p.code === "P001").id;
    raw = products.find((p) => p.code === "P002").id;
  });
  afterAll(async () => {
    for (const id of ids) await call("DELETE", `/api/boms/${id}?companyId=${companyId}`);
    await close();
  });

  it("keeps exactly one default per product", async () => {
    const a = await post();
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body.isDefault).toBe(true);
    const b = await post({ name: `B ${tag}`, isDefault: true });
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    expect((await call("GET", `/api/boms/${a.body.id}?companyId=${companyId}`)).body.isDefault).toBe(false);
  });

  it("edits the lines", async () => {
    const r = await call("PUT", `/api/boms/${ids[0]}?companyId=${companyId}`, body({ lines: [{ productId: raw, qty: "3.5" }] }));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(Number(r.body.lines[0].qty)).toBe(3.5);
  });

  it("is kept on the stock issue loaded from it, and cannot then be deleted", async () => {
    const { branchId } = await seededContext(call);
    // put the material in stock first, so the issue can be confirmed on its own data
    const lines = [{ productId: raw, qty: "1", batchNo: `BOM-${tag}`, expiryDate: "2027-03-31" }];
    const base = { companyId, branchId, entryDate: "2025-08-01" };
    const stock = await call("POST", "/api/stock-entries", { ...base, entryType: "ADJUSTMENT", direction: "INCREASE", reason: "FOUND", lines });
    expect(stock.status, JSON.stringify(stock.body)).toBe(201);
    expect((await call("POST", `/api/stock-entries/${stock.body.result.id}/confirm?companyId=${companyId}`, {})).status).toBe(200);
    const r = await call("POST", "/api/stock-entries", { ...base, entryType: "ISSUE", issuedTo: "Plant", bomId: ids[0], bomQty: "5", lines });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.document.bomId).toBe(ids[0]);
    expect(Number(r.body.document.bomQty)).toBe(5);
    expect((await call("DELETE", `/api/boms/${ids[0]}?companyId=${companyId}`)).status).toBe(409);
    const done = await call("POST", `/api/stock-entries/${r.body.result.id}/confirm?companyId=${companyId}`, {});
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    const open = await call("GET", `/api/stock-entries/open-issues?companyId=${companyId}&branchId=${branchId}&for=receipt`);
    const mine = (open.body as any[]).find((i) => i.id === r.body.result.id);
    expect(mine.madeProductId).toBe(made);
    expect(Number(mine.madeQty)).toBe(5);
    const report = await call("GET", `/api/boms/variance?companyId=${companyId}&branchId=${branchId}&from=2025-08-01&to=2025-08-01`);
    expect(report.status, JSON.stringify(report.body)).toBe(200);
    const row = (report.body as any[]).find((x) => x.issueId === r.body.result.id);
    // 3.5 per 10 made, so 5 needs 1.75 (rounded up to the unit's decimals); 1 was issued
    expect(row.actual).toBe(1);
    expect(row.planned).toBeGreaterThanOrEqual(1.75);
    expect(row.difference).toBeCloseTo(1 - row.planned, 6);
    await call("POST", `/api/stock-entries/${r.body.result.id}/reverse?companyId=${companyId}`, { date: "2025-08-01", reason: "test" });
    await call("POST", `/api/stock-entries/${stock.body.result.id}/reverse?companyId=${companyId}`, { date: "2025-08-01", reason: "test" });
  });

  it("refuses bad input", async () => {
    expect((await post({ name: `a ${tag}` })).status).toBe(409);
    expect((await post({ name: `C ${tag}`, lines: [{ productId: made, qty: "1" }] })).status).toBe(400);
    expect((await post({ name: `C ${tag}`, lines: [{ productId: raw, qty: "1" }, { productId: raw, qty: "1" }] })).status).toBe(400);
    expect((await post({ name: `C ${tag}`, outputQty: "0" })).status).toBe(400);
    expect((await post({ name: `C ${tag}`, lines: [] })).status).toBe(400);
  });
});
