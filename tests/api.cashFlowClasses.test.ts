import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DB_READY, seededContext, startApi } from "./helpers";

let api: Awaited<ReturnType<typeof startApi>>;
let companyId = 0;

describe.skipIf(!DB_READY)("cash flow classes", () => {
  beforeAll(async () => { api = await startApi(); ({ companyId } = await seededContext(api.call)); });
  afterAll(async () => { if (api) await api.close(); });

  it("saves, clears and refuses a class", async () => {
    const path = `/api/cash-flow-classes?companyId=${companyId}`;
    const get = async () => (await api.call("GET", path)).body as any;
    const group = (await get()).groups.find((g: any) => g.type === "ASSET");
    const put = (cashFlowClass: string | null, id = group.id) => api.call("PUT", path, { level: "group", id, cashFlowClass });
    expect((await put("INVESTING")).status).toBe(200);
    expect((await get()).groups.find((g: any) => g.id === group.id).cashFlowClass).toBe("INVESTING");
    expect((await put("DEPRECIATION")).status).toBe(400);
    expect((await put("INVESTING", 99999999)).status).toBe(404);
    expect((await put(null)).status).toBe(200);
  });
});
