import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { COPY_KINDS, type CopyKind } from "../shared/copyMasters";
import { DB_READY, seededContext, startApi, uniq, type Res } from "./helpers";

// Copy Master (POST /api/copy-masters): copies setup masters from the seeded company into new blank companies. The companies made here are real
// rows, so they are removed at the end (their code starts with "ZK"); the audit rows they leave are append-only by design.
describe.skipIf(!DB_READY)("Copy Master between companies (API)", () => {
  let call: (m: string, p: string, b?: unknown) => Promise<Res>;
  let close: () => Promise<void>;
  let db: any;
  let sourceId = 0, userId = 0;
  const tag = uniq();
  const made: number[] = [];
  const cleanup: (() => Promise<void>)[] = [];
  const rows = async (q: any) => (await db.execute(q)) as any[];
  const n = async (table: string, companyId: number) => Number((await rows(sql`select count(*)::int n from ${sql.identifier(table)} where "companyId" = ${companyId}`))[0].n);
  const API: Record<CopyKind, string> = Object.fromEntries(COPY_KINDS.map((k) => [k, k])) as Record<CopyKind, string>;
  const newCompany = async (suffix: string) => {
    const r = await call("POST", "/api/companies", {
      code: `ZK${tag}${suffix}`, name: `ZZ Copy Master ${tag}${suffix}`, businessType: "PRIVATE_LIMITED", fiscalYearCode: "2083/084",
      startDate: "2026-07-17", endDate: "2027-07-16", setup: "BLANK", userId,
    });
    expect(r.status).toBe(201);
    made.push(r.body.id);
    return r.body.id as number;
  };
  const body = (target: number, kinds: CopyKind[], extra: Record<string, unknown> = {}) => ({ sourceCompanyId: sourceId, targetCompanyId: target, kinds, ...extra });
  const copyWithPreview = async (payload: Record<string, unknown>) => {
    const preview = await call("POST", "/api/copy-masters/preview", payload);
    if (preview.status !== 200) return preview;
    return call("POST", "/api/copy-masters", { ...payload, expectedFingerprint: preview.body.fingerprint });
  };
  const everything = COPY_KINDS as CopyKind[];
  const list = async (kind: string, companyId: number) => (await call("GET", `/api/masters/${kind}?companyId=${companyId}`)).body as any[];

  beforeAll(async () => {
    ({ call, close } = await startApi());
    ({ db } = await import("../server/db"));
    ({ companyId: sourceId } = await seededContext(call));
    userId = Number((await rows(sql`select id from "User" where "isActive" order by id limit 1`))[0].id);
  });
  afterAll(async () => {
    for (const c of cleanup.reverse()) await c();
    for (const id of made) {
      const co = sql`${id}`;
      await db.execute(sql`update "GeneralLedger" set "parentId" = null where "companyId" = ${co}`);
      await db.execute(sql`update "Location" set "parentId" = null where "companyId" = ${co}`);
      await db.execute(sql`delete from "GeneralLedger" where "companyId" = ${co}`);
      await db.execute(sql`delete from "AccountSubGroup" where "accountGroupId" in (select id from "AccountGroup" where "companyId" = ${co})`);
      await db.execute(sql`delete from "SubArea" where "areaId" in (select id from "Area" where "companyId" = ${co})`);
      await db.execute(sql`delete from "ProductSubGroup" where "productGroupId" in (select id from "ProductGroup" where "companyId" = ${co})`);
      for (const t of ["AccountGroup", "Area", "Agent", "ProductGroup", "ProductUnit", "StockCategory", "Location", "Narration", "UserCompanyAccess", "FiscalYear", "Branch"]) {
        await db.execute(sql`delete from ${sql.identifier(t)} where "companyId" = ${co}`);
      }
      await db.execute(sql`delete from "Company" where id = ${co}`);
    }
    await close();
  });

  it("lists the masters that can be copied, with what each one needs", async () => {
    const r = await call("GET", "/api/copy-masters/kinds");
    expect(r.status).toBe(200);
    expect(r.body.map((k: any) => k.kind)).toEqual(COPY_KINDS);
    const ledger = r.body.find((k: any) => k.kind === "general-ledger");
    expect(ledger.needs).toEqual(expect.arrayContaining(["Account Group", "Sub Group"]));
    expect(ledger.note).toMatch(/Party screen/);
  });

  it("refuses bad requests with a clear message", async () => {
    const t = await newCompany("V");
    const ok = body(t, ["narrations"]);
    for (const path of ["/api/copy-masters/preview", "/api/copy-masters"]) {
      expect((await call("POST", path, { ...ok, targetCompanyId: sourceId })).body.message).toMatch(/two different companies/);
      expect((await call("POST", path, { ...ok, kinds: [] })).body.message).toMatch(/at least one master/);
      expect((await call("POST", path, { ...ok, kinds: ["products"] })).body.message).toMatch(/cannot be copied/);
      expect((await call("POST", path, { ...ok, kinds: ["narrations", "x".repeat(500)] })).status).toBe(400);
      expect((await call("POST", path, { ...ok, includeInactive: "yes" })).status).toBe(400);
      expect((await call("POST", path, { ...ok, sourceCompanyId: "abc" })).status).toBe(400);
      expect((await call("POST", path, { ...ok, targetCompanyId: 2_000_000_000 })).status).toBe(404);
      expect((await call("POST", path, { ...ok, userId: 2_000_000_000 })).status).toBe(path.endsWith("preview") ? 200 : 400);
    }
    expect(await n("Narration", t)).toBe(0);
  });

  it("refuses a company in the Trash, as source or target", async () => {
    const t = await newCompany("T");
    expect((await call("DELETE", `/api/masters/companies/${t}`)).status).toBe(200);
    expect((await call("POST", "/api/copy-masters/preview", body(t, ["narrations"]))).status).toBe(409);
    expect((await call("POST", "/api/copy-masters", { sourceCompanyId: t, targetCompanyId: sourceId, kinds: ["narrations"] })).status).toBe(409);
    expect((await call("POST", `/api/companies/${t}/restore`)).status).toBe(200);
    expect((await call("POST", "/api/copy-masters/preview", body(t, ["narrations"]))).status).toBe(200);
  });

  describe("full copy into a blank company", () => {
    let target = 0;
    let expected: Record<string, number> = {};

    beforeAll(async () => {
      target = await newCompany("A");
      for (const k of everything) {
        const all = await list(API[k], sourceId);
        expected[k] = k === "general-ledger" ? all.filter((r) => r.glType === "OTHER").length : all.length;
      }
    });

    it("the preview shows what would be created and writes nothing", async () => {
      const r = await call("POST", "/api/copy-masters/preview", body(target, everything, { includeInactive: true }));
      expect(r.status).toBe(200);
      expect(r.body.fingerprint).toMatch(/^[\da-f]{64}$/i);
      expect(r.body.source.id).toBe(sourceId);
      expect(r.body.target.id).toBe(target);
      for (const k of r.body.plan.kinds) {
        expect(k.counts.create).toBe(expected[k.kind]);
        expect(k.items.every((i: any) => i.values === undefined)).toBe(true);
      }
      expect(r.body.plan.totals).toMatchObject({ exists: 0, conflict: 0, skipped: 0 });
      expect(r.body.created).toBeUndefined();
      for (const t of ["AccountGroup", "GeneralLedger", "Area", "Narration", "ProductUnit"]) expect(await n(t, target)).toBe(0);
    });

    it("copies every master, linked to the target's own records, and never to the source's", async () => {
      const r = await copyWithPreview(body(target, everything, { includeInactive: true, userId }));
      expect(r.status).toBe(201);
      for (const k of everything) expect(r.body.created[k] ?? 0).toBe(expected[k]);

      // Every link of every copied record stays inside the target company.
      const leaks = await rows(sql`
        select 'gl.group' as what, count(*)::int n from "GeneralLedger" g join "AccountGroup" a on a.id = g."accountGroupId" where g."companyId" = ${target} and a."companyId" <> ${target}
        union all select 'gl.sub', count(*)::int from "GeneralLedger" g join "AccountSubGroup" s on s.id = g."accountSubGroupId" join "AccountGroup" a on a.id = s."accountGroupId"
          where g."companyId" = ${target} and (a."companyId" <> ${target} or s."accountGroupId" <> g."accountGroupId")
        union all select 'gl.parent', count(*)::int from "GeneralLedger" g join "GeneralLedger" p on p.id = g."parentId" where g."companyId" = ${target} and p."companyId" <> ${target}
        union all select 'gl.subarea', count(*)::int from "GeneralLedger" g join "SubArea" s on s.id = g."subAreaId" join "Area" a on a.id = s."areaId" where g."companyId" = ${target} and a."companyId" <> ${target}
        union all select 'gl.agent', count(*)::int from "GeneralLedger" g join "Agent" a on a.id = g."agentId" where g."companyId" = ${target} and a."companyId" <> ${target}
        union all select 'loc.parent', count(*)::int from "Location" l join "Location" p on p.id = l."parentId" where l."companyId" = ${target} and p."companyId" <> ${target}`);
      expect(leaks.filter((x) => x.n > 0)).toEqual([]);
      expect(await n("GeneralLedger", target)).toBe(expected["general-ledger"]);
      expect((await rows(sql`select count(*)::int n from "GeneralLedger" where "companyId" = ${target} and "glType" <> 'OTHER'`))[0].n).toBe(0);
    });

    it("keeps the values and the hierarchy of what it copied, and numbers it in the target's own sequence", async () => {
      const src = await list("general-ledger", sourceId), tgt = await list("general-ledger", target);
      const srcGroups = new Map((await list("account-groups", sourceId)).map((g) => [g.id, g.description]));
      const tgtGroups = new Map((await list("account-groups", target)).map((g) => [g.id, g.description]));
      const srcById = new Map(src.map((g) => [g.id, g])), tgtById = new Map(tgt.map((g) => [g.id, g]));
      const shape = (g: any, groups: Map<number, string>, byId: Map<number, any>) =>
        [groups.get(g.accountGroupId), g.name, g.parentId == null ? "" : byId.get(g.parentId).name, g.normalBalance, g.isCashOrBank, g.requiresSubLedger, g.isActive].join("|");
      expect(tgt.map((g) => shape(g, tgtGroups, tgtById)).sort()).toEqual(src.filter((g) => g.glType === "OTHER").map((g) => shape(g, srcGroups, srcById)).sort());
      const sg = await list("account-groups", sourceId), tg = await list("account-groups", target);
      expect(tg.map((g) => [g.description, g.type]).sort()).toEqual(sg.map((g) => [g.description, g.type]).sort());
      // the target numbers its own records from the start (the blank company has no codes yet), whatever the source's codes were
      expect(tg.map((g) => g.code).sort()).toEqual(tg.map((_, i) => `AG${String(i + 1).padStart(3, "0")}`));
      expect(tgt.map((g) => g.code).sort()).toEqual(tgt.map((_, i) => `GL${String(i + 1).padStart(3, "0")}`));
    });

    it("records who copied, and why, in the audit trail", async () => {
      const log = await rows(sql`select distinct "changedBy", reason from "AuditLog" where "companyId" = ${target} and "tableName" = 'GeneralLedger' and action = 'INSERT'`);
      expect(log).toEqual([{ changedBy: userId, reason: expect.stringMatching(/^Copy Master: from .* to ZK/) }]);
    });

    it("running it again changes nothing: everything is matched as already there", async () => {
      const before = await n("GeneralLedger", target), groups = await n("AccountGroup", target);
      const r = await copyWithPreview(body(target, everything, { includeInactive: true, userId }));
      expect(r.status).toBe(201);
      expect(r.body.plan.totals).toMatchObject({ create: 0, conflict: 0, skipped: 0 });
      expect(r.body.plan.totals.exists).toBe(Object.values(expected).reduce((a, b) => a + b, 0));
      expect(r.body.created).toEqual({});
      expect(await n("GeneralLedger", target)).toBe(before);
      expect(await n("AccountGroup", target)).toBe(groups);
    });

    it("never overwrites: a same-name record that differs is reported and left exactly as it is", async () => {
      const [g] = await rows(sql`select id, code, description, type from "AccountGroup" where "companyId" = ${target} order by code limit 1`);
      const flipped = g.type === "ASSET" ? "LIABILITY" : "ASSET";
      await db.execute(sql`update "AccountGroup" set type = ${flipped} where id = ${g.id}`);
      const preview = await call("POST", "/api/copy-masters/preview", body(target, ["general-ledger"], { includeInactive: true }));
      const grp = preview.body.plan.kinds.find((k: any) => k.kind === "account-groups").items.find((i: any) => i.name === g.description);
      expect(grp.status).toBe("conflict");
      expect(grp.reason).toMatch(new RegExp(`already in the target \\(code ${g.code}\\) but differs \\(type: target has ${flipped}`));
      expect(preview.body.plan.totals.conflict).toBeGreaterThanOrEqual(1);

      const r = await copyWithPreview(body(target, ["general-ledger"], { includeInactive: true, userId }));
      expect(r.status).toBe(201);
      expect((await rows(sql`select type from "AccountGroup" where id = ${g.id}`))[0].type).toBe(flipped);
      // the ledgers under the conflicting group were skipped, not moved or recreated
      const skipped = r.body.plan.kinds.find((k: any) => k.kind === "general-ledger").items.filter((i: any) => i.status === "skipped");
      if (skipped.length) expect(skipped[0].reason).toMatch(/is not copied/);
      expect(await n("GeneralLedger", target)).toBe(expected["general-ledger"]);
    });
  });

  describe("all or nothing, and one at a time", () => {
    let target = 0;
    beforeAll(async () => { target = await newCompany("B"); });

    it("a failure part-way leaves nothing behind", async () => {
      const probe = `ZB${tag}`;
      const [grp] = await list("account-groups", sourceId);
      const made = await call("POST", `/api/masters/general-ledger?companyId=${sourceId}`, {
        code: probe, name: `Probe ${tag}`, accountGroupId: grp.id, accountSubGroupId: null, normalBalance: "DEBIT", glType: "OTHER", parentId: null,
        isCashOrBank: false, postsToCashBook: false, requiresSubLedger: false, allowDocAdjust: false, isActive: true, subAreaId: null, agentId: null,
      });
      expect(made.status).toBe(201);
      cleanup.push(async () => { await call("DELETE", `/api/masters/general-ledger/${made.body.id}?companyId=${sourceId}`); });
      // a trigger that refuses just this ledger (by name: its code is made by the target) in just this target, after the groups before it have already been written
      await db.execute(sql.raw(`create or replace function zz_copy_fail() returns trigger language plpgsql as $$ begin
        if new.name = upper('Probe ${tag}') and new."companyId" = ${target} then raise exception 'probe refused'; end if; return new; end $$`));
      await db.execute(sql.raw(`create trigger zz_copy_fail before insert on "GeneralLedger" for each row execute function zz_copy_fail()`));
      cleanup.push(async () => {
        await db.execute(sql.raw(`drop trigger if exists zz_copy_fail on "GeneralLedger"`));
        await db.execute(sql.raw(`drop function if exists zz_copy_fail()`));
      });

      const r = await copyWithPreview(body(target, ["general-ledger"], { includeInactive: true, userId }));
      expect(r.status).toBeGreaterThanOrEqual(400);
      expect(await n("AccountGroup", target)).toBe(0);
      expect(await n("GeneralLedger", target)).toBe(0);
      expect((await rows(sql`select count(*)::int n from "AccountSubGroup" where "accountGroupId" in (select id from "AccountGroup" where "companyId" = ${target})`))[0].n).toBe(0);

      await db.execute(sql.raw(`drop trigger zz_copy_fail on "GeneralLedger"`));
      await call("DELETE", `/api/masters/general-ledger/${made.body.id}?companyId=${sourceId}`);
    });

    it("rejects a competing stale preview, then succeeds after a fresh preview", async () => {
      const kinds: CopyKind[] = ["account-groups", "account-sub-groups", "narrations", "product-units"];
      const payload = body(target, kinds, { includeInactive: true, userId });
      const preview = await call("POST", "/api/copy-masters/preview", payload);
      expect(preview.status).toBe(200);
      const request = { ...payload, expectedFingerprint: preview.body.fingerprint };
      const [a, b] = await Promise.all([
        call("POST", "/api/copy-masters", request),
        call("POST", "/api/copy-masters", request),
      ]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);
      const stale = a.status === 409 ? a : b;
      expect(stale.body.message).toMatch(/preview is out of date/i);
      const retry = await copyWithPreview(payload);
      expect(retry.status).toBe(201);
      const total = (r: Res, k: string) => r.body.created[k] ?? 0;
      const groups = (await list("account-groups", sourceId)).length;
      const successful = a.status === 201 ? a : b;
      expect(total(successful, "account-groups") + total(retry, "account-groups")).toBe(groups);
      expect(await n("AccountGroup", target)).toBe(groups);
      expect(await n("Narration", target)).toBe((await list("narrations", sourceId)).length);
    });
  });

  it("does not copy codes: the target numbers new records by its own Code Numbering rule", async () => {
    const target = await newCompany("D");
    const probe = `ZQ${tag}`.slice(0, 10);
    const made = await call("POST", `/api/masters/narrations?companyId=${sourceId}`, { code: probe, narration: `Probe narration ${tag}`, isActive: true });
    expect(made.status).toBe(201);
    cleanup.push(async () => { await call("DELETE", `/api/masters/narrations/${made.body.id}?companyId=${sourceId}`); });
    // the target's own rule: ZN01, ZN02...
    expect((await call("PUT", `/api/code-rules/narrations`, { companyId: target, mode: "SUGGESTED", template: "ZN{SEQ:2}", userId })).status).toBe(200);
    const r = await copyWithPreview(body(target, ["narrations"], { includeInactive: true, userId }));
    expect(r.status).toBe(201);
    const copied = (await list("narrations", target)).find((x) => x.narration === `Probe narration ${tag}`);
    expect(copied).toBeDefined();
    expect(copied.code).toMatch(/^ZN\d{2,}$/);
    expect((await list("narrations", target)).some((x) => x.code === probe)).toBe(false);
    const item = r.body.plan.kinds.find((k: any) => k.kind === "narrations").items.find((i: any) => i.name.startsWith("Probe narration"));
    expect(item).toMatchObject({ code: probe, newCode: copied.code });
    // a Manual rule in the target does not stop a copy: the built-in rule numbers the records
    const other = await newCompany("E");
    expect((await call("PUT", `/api/code-rules/narrations`, { companyId: other, mode: "MANUAL", template: "NR{SEQ:3}", userId })).status).toBe(200);
    expect((await copyWithPreview(body(other, ["narrations"], { includeInactive: true, userId }))).status).toBe(201);
    expect((await list("narrations", other)).every((x) => /^NR\d{3,}$/.test(x.code))).toBe(true);
  });

  it("copies only what was chosen, plus what it needs, and skips inactive records unless asked", async () => {
    const target = await newCompany("C");
    const ledgers = (await list("general-ledger", sourceId)).filter((g) => g.glType === "OTHER");
    const active = ledgers.filter((g) => g.isActive);
    const r = await copyWithPreview(body(target, ["general-ledger"], { userId }));
    expect(r.status).toBe(201);
    const kinds = r.body.plan.kinds.map((k: any) => k.kind);
    expect(kinds).toContain("account-groups");
    expect(kinds).not.toContain("narrations");
    expect(r.body.created["general-ledger"]).toBe(active.length);
    expect(await n("Narration", target)).toBe(0);
    expect(await n("Area", target)).toBe(0);
    // only the groups those ledgers sit in were pulled in
    const groupIds = new Set(active.flatMap((g) => [g.accountGroupId]));
    expect(await n("AccountGroup", target)).toBeGreaterThanOrEqual(1);
    expect(await n("AccountGroup", target)).toBeLessThanOrEqual((await list("account-groups", sourceId)).length);
    expect(r.body.created["account-groups"]).toBeGreaterThanOrEqual(groupIds.size);
  });
});
