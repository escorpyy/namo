import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { app } from "../server/app";
import { db } from "../server/db";
import * as S from "../server/db/schema";

let server: Server, base = "";
beforeAll(async () => { server = app.listen(0); await new Promise((r) => server.once("listening", r)); base = `http://127.0.0.1:${(server.address() as any).port}/api/cash-flow-classes`; });
afterAll(() => { server.close(); });

describe("cash flow classes", () => {
  it("saves, clears and refuses a class", async () => {
    const [company] = await db.select().from(S.company).limit(1);
    const url = `${base}?companyId=${company.id}`;
    const get = async () => (await fetch(url)).json() as any;
    const group = (await get()).groups.find((g: any) => g.type === "ASSET");
    const put = (cashFlowClass: string | null, id = group.id) => fetch(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ level: "group", id, cashFlowClass }) });
    expect((await put("INVESTING")).status).toBe(200);
    expect((await get()).groups.find((g: any) => g.id === group.id).cashFlowClass).toBe("INVESTING");
    expect((await put("DEPRECIATION")).status).toBe(400);
    expect((await put("INVESTING", 99999999)).status).toBe(404);
    expect((await put(null)).status).toBe(200);
  });
});
