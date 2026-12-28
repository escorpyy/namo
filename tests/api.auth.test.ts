import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { DB_READY, signInCookie } from "./helpers";

describe.skipIf(!DB_READY)("login", () => {
  let server: Server, base = "";
  beforeAll(async () => {
    const { app } = await import("../server/app");
    server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => { await new Promise((r) => server?.close(r)); });
  const post = (path: string, body: unknown) => fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  it("refuses API calls without a session, but answers the health check", async () => {
    expect((await fetch(`${base}/api/context`)).status).toBe(401);
    expect((await post("/api/masters/branches?companyId=1", {})).status).toBe(401);
    expect((await fetch(`${base}/api/health`)).status).toBe(200);
  });
  it("has no public sign-up and refuses a wrong password", async () => {
    expect((await post("/api/auth/sign-up/email", { name: "x", email: "x@test.local", password: "password-123" })).ok).toBe(false);
    expect((await post("/api/auth/sign-in/email", { email: "nobody@test.local", password: "password-123" })).status).toBe(401);
  });
  it("lets a signed-in user in until sign-out", async () => {
    const cookie = await signInCookie(base);
    const context = () => fetch(`${base}/api/context`, { headers: { Cookie: cookie } });
    expect((await context()).status).toBe(200);
    await fetch(`${base}/api/auth/sign-out`, { method: "POST", headers: { Cookie: cookie, Origin: "http://localhost:5173", "Content-Type": "application/json" }, body: "{}" });
    expect((await context()).status).toBe(401);
  });
});
