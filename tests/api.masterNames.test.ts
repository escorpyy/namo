import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { DB_READY, seededContext, startApi, uniq, type Res } from "./helpers";

// Master names are always UPPERCASE and single-spaced, and a ledger's name (so a party's name too) is unique within its company.
// Free text (narration, phone, address ...) keeps what was typed.
describe.skipIf(!DB_READY)("Master names: uppercase and unique (API + database)", () => {
  let call: (m: string, p: string, b?: unknown) => Promise<Res>;
  let close: () => Promise<void>;
  let companyId = 0;
  let otherCompanyId = 0;
  let sg = 0, group = 0, otherSg = 0, otherGroup = 0;
  const tag = uniq();
  const glIds: number[] = [];
  const partyIds: number[] = [];
  const otherGlIds: number[] = [];

  beforeAll(async () => {
    ({ call, close } = await startApi());
    ({ companyId } = await seededContext(call));
    otherCompanyId = (await call("GET", "/api/context")).body.companies.find((c: any) => c.id !== companyId).id;
    const sub = async (cid: number) => (await call("GET", `/api/masters/account-sub-groups?companyId=${cid}`)).body.find((s: any) => s.description === "BANK ACCOUNTS");
    const a = await sub(companyId), b = await sub(otherCompanyId);
    [sg, group, otherSg, otherGroup] = [a.id, a.accountGroupId, b.id, b.accountGroupId];
  });
  afterAll(async () => {
    for (const id of partyIds.reverse()) await call("DELETE", `/api/masters/party/${id}`);
    for (const id of glIds.reverse()) await call("DELETE", `/api/masters/general-ledger/${id}`);
    for (const id of otherGlIds) await call("DELETE", `/api/masters/general-ledger/${id}?companyId=${otherCompanyId}`);
    await close();
  });

  const glBody = (over: Record<string, unknown> = {}) => ({
    code: `NM${tag}`, name: `Name test ${tag}`, accountGroupId: group, accountSubGroupId: sg, normalBalance: "DEBIT", glType: "OTHER", isActive: true,
    isCashOrBank: false, postsToCashBook: false, requiresSubLedger: false, allowDocAdjust: false, ...over,
  });
  const postGl = async (body: Record<string, unknown>, cid = companyId) => {
    const r = await call("POST", `/api/masters/general-ledger?companyId=${cid}`, body);
    if (r.status === 201) (cid === companyId ? glIds : otherGlIds).push(r.body.id);
    return r;
  };
  const postParty = async (body: Record<string, unknown>) => {
    const r = await call("POST", `/api/masters/party?companyId=${companyId}`, body);
    if (r.status === 201) partyIds.push(r.body.id);
    return r;
  };
  const partyBody = (over: Record<string, unknown> = {}) => ({
    code: `NP${tag}`, name: `Party name ${tag}`, accountGroupId: group, accountSubGroupId: sg, glType: "CUSTOMER", isActive: true, isVatRegistered: false, ...over,
  });

  it("a ledger name is stored trimmed, single-spaced and UPPERCASE", async () => {
    const r = await postGl(glBody({ code: `NA${tag}`, name: `  mixed   Case ${tag.toLowerCase()}  ` }));
    expect(r.status).toBe(201);
    expect(r.body.name).toBe(`MIXED CASE ${tag}`);
  });

  it("the same ledger name in the same company is 409, whatever the case or spacing; the first one is untouched", async () => {
    const first = await postGl(glBody({ code: `NB${tag}`, name: `Cash drawer ${tag}` }));
    expect(first.status).toBe(201);
    for (const name of [`CASH DRAWER ${tag}`, `cash drawer ${tag}`, `  Cash   Drawer ${tag} `]) {
      const dup = await postGl(glBody({ code: `NC${tag}`, name }));
      expect(dup.status, name).toBe(409);
      expect(dup.body.field).toBe("name");
    }
    const rows = (await call("GET", `/api/masters/general-ledger?companyId=${companyId}`)).body.filter((g: any) => g.name === `CASH DRAWER ${tag}`);
    expect(rows).toHaveLength(1);
  });

  it("another company may use the same name", async () => {
    const r = await postGl(glBody({ code: `ND${tag}`, name: `Cash drawer ${tag}`, accountGroupId: otherGroup, accountSubGroupId: otherSg }), otherCompanyId);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
  });

  it("renaming onto another ledger's name is 409; saving a ledger under its own name (any case) is fine", async () => {
    const a = await postGl(glBody({ code: `NE${tag}`, name: `Alpha ${tag}` }));
    const b = await postGl(glBody({ code: `NF${tag}`, name: `Beta ${tag}` }));
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect((await call("PUT", `/api/masters/general-ledger/${b.body.id}`, glBody({ code: `NF${tag}`, name: `alpha ${tag}` }))).status).toBe(409);
    const own = await call("PUT", `/api/masters/general-ledger/${a.body.id}`, glBody({ code: `NE${tag}`, name: `alpha ${tag}` }));
    expect(own.status).toBe(200);
    expect(own.body.name).toBe(`ALPHA ${tag}`);
  });

  it("a party is a ledger: its name is stored UPPERCASE and cannot repeat any ledger's or party's name in the company", async () => {
    const p = await postParty(partyBody({ code: `NG${tag}`, name: `Ram traders ${tag}` }));
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    expect(p.body.name).toBe(`RAM TRADERS ${tag}`);

    const sameParty = await postParty(partyBody({ code: `NH${tag}`, name: `ram TRADERS ${tag}` }));
    expect(sameParty.status).toBe(409);
    expect(sameParty.body.field).toBe("name");

    const asLedger = await postGl(glBody({ code: `NI${tag}`, name: `Ram Traders ${tag}` }));
    expect(asLedger.status).toBe(409);

    // the other way round: a party cannot take the name of a plain ledger
    const plain = await postGl(glBody({ code: `NJ${tag}`, name: `Plain ledger ${tag}` }));
    expect(plain.status).toBe(201);
    expect((await postParty(partyBody({ code: `NK${tag}`, name: `plain LEDGER ${tag}` }))).status).toBe(409);

    // and a failed create leaves no orphan ledger behind
    const orphan = (await call("GET", `/api/masters/general-ledger?companyId=${companyId}`)).body.filter((g: any) => g.code === `NH${tag}` || g.code === `NK${tag}`);
    expect(orphan).toHaveLength(0);

    // keeping its own name on edit is fine
    const same = await call("PUT", `/api/masters/party/${p.body.id}`, partyBody({ code: `NG${tag}`, name: `RAM TRADERS ${tag}`, phone: "01-555" }));
    expect(same.status, JSON.stringify(same.body)).toBe(200);
  });

  it("other masters are UPPERCASE too, and free text is left alone", async () => {
    const area = await call("POST", `/api/masters/areas?companyId=${companyId}`, { code: `AR${tag}`.slice(0, 8), name: `  Far   west ${tag} `, shortName: "fw", isActive: true });
    expect(area.status, JSON.stringify(area.body)).toBe(201);
    expect(area.body.name).toBe(`FAR WEST ${tag}`);
    expect((await call("DELETE", `/api/masters/areas/${area.body.id}?companyId=${companyId}`)).status).toBe(200);

    const narration = await call("POST", `/api/masters/narrations?companyId=${companyId}`, { code: `NR${tag}`.slice(0, 8), narration: `Being cash paid to ${tag.toLowerCase()}`, isActive: true });
    expect(narration.status, JSON.stringify(narration.body)).toBe(201);
    expect(narration.body.narration).toBe(`Being cash paid to ${tag.toLowerCase()}`);
    await call("DELETE", `/api/masters/narrations/${narration.body.id}?companyId=${companyId}`);
  });

  it("the database applies the same rule to a raw insert, and refuses a duplicate even when the API is bypassed", async () => {
    const { db } = await import("../server/db");
    const insert = (code: string, name: string) =>
      db.execute(sql`insert into "GeneralLedger"("companyId",code,name,"accountGroupId","accountSubGroupId","normalBalance","updatedAt") values (${companyId},${code},${name},${group},${sg},'DEBIT',now())`);
    await insert(`NL${tag}`, `  raw   insert ${tag.toLowerCase()} `);
    const [row] = (await db.execute(sql`select name from "GeneralLedger" where "companyId" = ${companyId} and code = ${`NL${tag}`}`)) as unknown as { name: string }[];
    expect(row.name).toBe(`RAW INSERT ${tag}`);
    await expect(insert(`NM2${tag}`, `Raw Insert ${tag}`)).rejects.toThrow();
    await db.execute(sql`delete from "GeneralLedger" where "companyId" = ${companyId} and code = ${`NL${tag}`}`);
  });
});
