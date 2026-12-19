import { describe, expect, it } from "vitest";
import { COPY_ORDER, CopyTooLargeError, closureOf, planCopy, publicPlan, type CopyKind, type KindPlan, type Row } from "../shared/copyMasters";

const grp = (id: number, code: string, description: string, type = "ASSET", over: Row = {}): Row => ({ id, code, description, type, cashFlowClass: null, isActive: true, ...over });
const sub = (id: number, accountGroupId: number, code: string, description: string, over: Row = {}): Row => ({ id, accountGroupId, code, description, cashFlowClass: null, isActive: true, ...over });
const gl = (id: number, code: string, name: string, accountGroupId: number, over: Row = {}): Row => ({
  id, code, name, accountGroupId, accountSubGroupId: null, normalBalance: "DEBIT", glType: "OTHER", parentId: null, isCashOrBank: false, cashFlowClass: null,
  postsToCashBook: false, requiresSubLedger: false, allowDocAdjust: false, isActive: true, subAreaId: null, agentId: null, ...over,
});
const plan = (kinds: CopyKind[], source: Partial<Record<CopyKind, Row[]>>, target: Partial<Record<CopyKind, Row[]>> = {}, extra: { includeInactive?: boolean; templates?: Partial<Record<CopyKind, string>> } = {}) =>
  planCopy({ kinds, source, target, ...extra });
const kind = (p: ReturnType<typeof planCopy>, k: CopyKind): KindPlan => p.kinds.find((x) => x.kind === k)!;
const statusOf = (p: ReturnType<typeof planCopy>, k: CopyKind) => Object.fromEntries(kind(p, k).items.map((i) => [i.code, i.status]));

describe("planCopy", () => {
  it("orders masters so everything is planned after what it links to", () => {
    expect(COPY_ORDER.indexOf("account-groups")).toBeLessThan(COPY_ORDER.indexOf("account-sub-groups"));
    expect(COPY_ORDER.indexOf("account-sub-groups")).toBeLessThan(COPY_ORDER.indexOf("general-ledger"));
    expect(COPY_ORDER.indexOf("sub-areas")).toBeLessThan(COPY_ORDER.indexOf("general-ledger"));
    expect(COPY_ORDER.indexOf("agents")).toBeLessThan(COPY_ORDER.indexOf("general-ledger"));
    expect(closureOf(["general-ledger"])).toEqual(expect.arrayContaining(["account-groups", "account-sub-groups", "sub-areas", "areas", "agents"]));
  });

  it("creates what the target lacks and pulls in the groups a chosen ledger sits in, and only those", () => {
    const p = plan(["general-ledger"], {
      "account-groups": [grp(1, "CA", "Current Assets"), grp(2, "FA", "Fixed Assets")],
      "account-sub-groups": [sub(10, 1, "CASH", "Cash"), sub(11, 2, "LAND", "Land")],
      "general-ledger": [gl(100, "CASH01", "Cash in hand", 1, { accountSubGroupId: 10 })],
    });
    expect(statusOf(p, "account-groups")).toEqual({ CA: "create" });
    expect(kind(p, "account-groups").items[0].pulled).toBe(true);
    expect(statusOf(p, "account-sub-groups")).toEqual({ CASH: "create" });
    const ledger = kind(p, "general-ledger").items[0];
    expect(ledger.status).toBe("create");
    // the ledger points at the group and sub group created in the same copy, not at a real id yet
    expect(ledger.values).toMatchObject({ accountGroupId: { ref: "account-groups#1" }, accountSubGroupId: { ref: "account-sub-groups#10" } });
    expect(p.totals).toEqual({ create: 3, exists: 0, conflict: 0, skipped: 0 });
  });

  it("does not copy codes: new records are numbered by the target's own Code Numbering", () => {
    const p = plan(["general-ledger"], {
      "account-groups": [grp(1, "SRC-G", "Current Assets")],
      "account-sub-groups": [sub(10, 1, "SRC-S", "Cash")],
      "general-ledger": [gl(100, "SRC-L1", "Cash in hand", 1, { accountSubGroupId: 10 }), gl(101, "SRC-L2", "Bank", 1)],
    });
    expect(kind(p, "account-groups").items[0]).toMatchObject({ code: "SRC-G", newCode: "AG001" });
    expect(kind(p, "account-groups").items[0].values?.code).toBe("AG001");
    expect(kind(p, "account-sub-groups").items[0].values?.code).toBe("AS001");
    expect(kind(p, "general-ledger").items.map((i) => i.values?.code)).toEqual(["GL001", "GL002"]);
    const all = JSON.stringify(p.kinds.flatMap((k) => k.items.map((i) => i.values?.code)));
    expect(all).not.toMatch(/SRC/);
  });

  it("carries on from the target's own numbers and follows its template", () => {
    const source = { "account-groups": [grp(1, "A", "One"), grp(2, "B", "Two")] };
    const carry = plan(["account-groups"], source, { "account-groups": [grp(70, "AG005", "Existing"), grp(71, "AG009", "Other")] });
    expect(kind(carry, "account-groups").items.map((i) => i.newCode)).toEqual(["AG010", "AG011"]);
    const custom = plan(["account-groups"], source, {}, { templates: { "account-groups": "GRP{SEQ:4}" } });
    expect(kind(custom, "account-groups").items.map((i) => i.newCode)).toEqual(["GRP0001", "GRP0002"]);
  });

  it("numbers sub groups per group and can use the parent's new code", () => {
    const source = {
      "account-groups": [grp(1, "CA", "Current Assets"), grp(2, "CL", "Current Liabilities", "LIABILITY")],
      "account-sub-groups": [sub(10, 1, "X", "Cash"), sub(11, 1, "Y", "Bank"), sub(12, 2, "X", "Loans")],
    };
    const p = plan(["account-sub-groups"], source);
    expect(kind(p, "account-sub-groups").items.map((i) => [i.name, i.newCode])).toEqual([["Cash", "AS001"], ["Loans", "AS001"], ["Bank", "AS002"]]);
    const withParent = plan(["account-sub-groups"], source, {}, { templates: { "account-sub-groups": "{PARENT}-{SEQ:2}" } });
    expect(kind(withParent, "account-sub-groups").items.map((i) => i.newCode)).toEqual(["AG001-01", "AG002-01", "AG001-02"]);
  });

  it("uses the built-in rule when the target has none, and refuses a code longer than the master allows", () => {
    const rows = { "account-groups": [grp(1, "A", "One")] };
    expect(kind(plan(["account-groups"], rows), "account-groups").items[0].newCode).toBe("AG001");
    const long = plan(["account-groups"], rows, {}, { templates: { "account-groups": "ABCDEFGHIJ{SEQ:3}" } });
    expect(kind(long, "account-groups").items[0]).toMatchObject({ status: "conflict" });
    expect(kind(long, "account-groups").items[0].reason).toMatch(/longer than the 10 characters/);
  });

  it("matches the same record by name without case ('exists'), whatever its code, and points new children at the target's own ids", () => {
    const p = plan(["general-ledger"], {
      "account-groups": [grp(1, "ca", "Current Assets")],
      "general-ledger": [gl(100, "CASH01", "Cash in hand", 1)],
    }, {
      "account-groups": [grp(77, "ZZ9", "current assets")],
    });
    expect(statusOf(p, "account-groups")).toEqual({ ca: "exists" });
    expect(kind(p, "account-groups").items[0]).toMatchObject({ targetId: 77, targetCode: "ZZ9" });
    expect(kind(p, "general-ledger").items[0].values?.accountGroupId).toBe(77);
  });

  it("never changes a same-name record that differs: it is a conflict, and what hangs under it is skipped", () => {
    const p = plan(["general-ledger"], {
      "account-groups": [grp(1, "CA", "Current Assets", "ASSET")],
      "account-sub-groups": [sub(10, 1, "CASH", "Cash")],
      "general-ledger": [gl(100, "CASH01", "Cash in hand", 1, { accountSubGroupId: 10 })],
    }, {
      "account-groups": [grp(77, "ZZ9", "Current Assets", "LIABILITY")],
    });
    const g = kind(p, "account-groups").items[0];
    expect(g.status).toBe("conflict");
    expect(g.reason).toMatch(/'Current Assets' is already in the target \(code ZZ9\) but differs \(type: target has LIABILITY, source has ASSET\)/);
    expect(statusOf(p, "account-sub-groups")).toEqual({ CASH: "skipped" });
    expect(kind(p, "account-sub-groups").items[0].reason).toMatch(/Account Group Current Assets is not copied/);
    expect(statusOf(p, "general-ledger")).toEqual({ CASH01: "skipped" });
    expect(p.totals.create).toBe(0);
  });

  it("treats a same-name ledger in another group as a different ledger, and flags one whose settings differ", () => {
    const target = {
      "account-groups": [grp(77, "G1", "Current Assets"), grp(78, "G2", "Fixed Assets")],
      "general-ledger": [gl(500, "GL001", "Bank", 78)],
    };
    const elsewhere = plan(["general-ledger"], { "account-groups": [grp(1, "CA", "Current Assets")], "general-ledger": [gl(100, "L1", "Bank", 1)] }, target);
    expect(statusOf(elsewhere, "general-ledger")).toEqual({ L1: "create" });
    expect(kind(elsewhere, "general-ledger").items[0].newCode).toBe("GL002");

    const differs = plan(["general-ledger"], { "account-groups": [grp(1, "FA", "Fixed Assets")], "general-ledger": [gl(100, "L1", "Bank", 1, { normalBalance: "CREDIT" })] }, target);
    expect(kind(differs, "general-ledger").items[0].status).toBe("conflict");
    expect(kind(differs, "general-ledger").items[0].reason).toMatch(/normal balance: target has DEBIT, source has CREDIT/);
  });

  it("one target record matches one source record: a repeated name is created again, not lost", () => {
    const p = plan(["general-ledger"], {
      "account-groups": [grp(1, "CA", "Current Assets")],
      "general-ledger": [gl(100, "A", "Cash", 1), gl(101, "B", "Cash", 1)],
    }, { "account-groups": [grp(77, "X", "Current Assets")], "general-ledger": [gl(500, "GL001", "Cash", 77)] });
    expect(kind(p, "general-ledger").items.map((i) => i.status)).toEqual(["exists", "create"]);
    expect(kind(p, "general-ledger").items[1].newCode).toBe("GL002");
  });

  it("flags a new record whose short name is already used by a different one, instead of letting the database refuse it later", () => {
    const area = (id: number, code: string, name: string, shortName: string): Row => ({ id, code, name, shortName, isActive: true });
    const p = plan(["areas"], { areas: [area(1, "A9", "North Zone", "NZ")] }, { areas: [area(77, "AR001", "Northern Zone", "nz")] });
    expect(kind(p, "areas").items[0].status).toBe("conflict");
    expect(kind(p, "areas").items[0].reason).toMatch(/short name 'NZ' is already used in the target by Northern Zone \(code AR001\)/);
  });

  it("does not copy customer / vendor ledgers and says how many it left out", () => {
    const p = plan(["general-ledger"], {
      "account-groups": [grp(1, "CA", "Current Assets")],
      "general-ledger": [gl(100, "CASH", "Cash", 1), gl(101, "C001", "Ram Traders", 1, { glType: "CUSTOMER" }), gl(102, "V001", "Hari Supplies", 1, { glType: "VENDOR" })],
    });
    expect(statusOf(p, "general-ledger")).toEqual({ CASH: "create" });
    expect(kind(p, "general-ledger").notCopied).toMatchObject({ other: 2, otherReason: expect.stringMatching(/Party screen/) });
  });

  it("skips inactive records unless asked, but always carries an inactive record a chosen one needs", () => {
    const source = {
      "account-groups": [grp(1, "OLD", "Old group", "ASSET", { isActive: false }), grp(2, "NEW", "New group")],
      "general-ledger": [gl(100, "X", "Ledger under old group", 1), gl(101, "Y", "Inactive ledger", 2, { isActive: false })],
    };
    const p = plan(["general-ledger"], source);
    expect(statusOf(p, "general-ledger")).toEqual({ X: "create" });
    expect(kind(p, "general-ledger").notCopied.inactive).toBe(1);
    expect(statusOf(p, "account-groups")).toEqual({ OLD: "create" }); // needed by X, kept inactive as it was
    expect(kind(p, "account-groups").items[0].values?.isActive).toBe(false);
    const all = plan(["general-ledger"], source, {}, { includeInactive: true });
    expect(statusOf(all, "general-ledger")).toEqual({ X: "create", Y: "create" });
  });

  it("creates parents before children and keeps a ledger's parent link", () => {
    const p = plan(["general-ledger"], {
      "account-groups": [grp(1, "CA", "Current Assets")],
      "general-ledger": [gl(102, "C", "Grandchild", 1, { parentId: 101 }), gl(101, "B", "Child", 1, { parentId: 100 }), gl(100, "A", "Root", 1)],
    });
    const items = kind(p, "general-ledger").items;
    expect(items.map((i) => i.code)).toEqual(["A", "B", "C"]);
    expect(items.map((i) => i.depth)).toEqual([0, 1, 2]);
    expect(items.map((i) => i.newCode)).toEqual(["GL001", "GL002", "GL003"]);
    expect(items[2].values?.parentId).toEqual({ ref: "general-ledger#101" });
  });

  it("pulls in a parent ledger even when it is inactive", () => {
    const p = plan(["general-ledger"], {
      "account-groups": [grp(1, "CA", "Current Assets")],
      "general-ledger": [gl(100, "ROOT", "Root", 1, { isActive: false }), gl(101, "KID", "Kid", 1, { parentId: 100 })],
    });
    expect(statusOf(p, "general-ledger")).toEqual({ ROOT: "create", KID: "create" });
    expect(kind(p, "general-ledger").items[0].pulled).toBe(true);
  });

  it("skips a child whose parent ledger is a customer ledger", () => {
    const p = plan(["general-ledger"], {
      "account-groups": [grp(1, "CA", "Current Assets")],
      "general-ledger": [gl(100, "C001", "Customer", 1, { glType: "CUSTOMER" }), gl(101, "KID", "Kid", 1, { parentId: 100 })],
    });
    expect(statusOf(p, "general-ledger")).toEqual({ C001: "skipped", KID: "skipped" });
    expect(kind(p, "general-ledger").items[1].reason).toMatch(/Parent general ledger Customer is not copied/);
  });

  it("matches soft links (Sub Area, Agent) by name in the target, and leaves them blank with a warning when absent", () => {
    const base = {
      "account-groups": [grp(1, "CA", "Current Assets")],
      areas: [{ id: 5, code: "A1", name: "East", shortName: "E", isActive: true }],
      "sub-areas": [{ id: 6, code: "S1", areaId: 5, name: "East 1", shortName: "E1", isActive: true }],
      agents: [{ id: 7, code: "AG1", name: "Agent One", phone: null, isActive: true }],
      "general-ledger": [gl(100, "L1", "Ledger", 1, { subAreaId: 6, agentId: 7 })],
    };
    const blank = plan(["general-ledger"], base);
    const l = kind(blank, "general-ledger").items[0];
    expect(l.values).toMatchObject({ subAreaId: null, agentId: null });
    expect(l.warnings).toHaveLength(2);
    expect(l.warnings?.[0]).toMatch(/Sub Area East 1 is not in the target company/);
    expect(blank.warnings).toBe(2);

    const present = plan(["general-ledger"], base, {
      areas: [{ id: 50, code: "Q9", name: "East", shortName: "E", isActive: true }],
      "sub-areas": [{ id: 60, code: "Q10", areaId: 50, name: "east 1", shortName: "E1", isActive: true }],
      agents: [{ id: 70, code: "Q11", name: "AGENT ONE", phone: null, isActive: true }],
    });
    const m = kind(present, "general-ledger").items[0];
    expect(m.values).toMatchObject({ subAreaId: 60, agentId: 70 });
    expect(m.warnings).toBeUndefined();

    // chosen together: the ledger points at what the same copy creates
    const together = plan(["areas", "sub-areas", "agents", "general-ledger"], base);
    expect(kind(together, "general-ledger").items[0].values).toMatchObject({ subAreaId: { ref: "sub-areas#6" }, agentId: { ref: "agents#7" } });
    expect(together.warnings).toBe(0);
  });

  it("does not link to a same-name Sub Area that conflicted, nor guess between several", () => {
    const area = { id: 5, code: "A1", name: "East", shortName: "E", isActive: true };
    const p = plan(["areas", "sub-areas", "general-ledger"], {
      "account-groups": [grp(1, "CA", "Current Assets")],
      areas: [area],
      "sub-areas": [{ id: 6, code: "S1", areaId: 5, name: "East 1", shortName: "E1", isActive: true }],
      "general-ledger": [gl(100, "L1", "Ledger", 1, { subAreaId: 6 })],
    }, {
      areas: [{ ...area, id: 50, code: "Q1" }],
      "sub-areas": [{ id: 60, code: "Q2", areaId: 50, name: "East 1", shortName: "OTHER", isActive: true }],
    });
    expect(statusOf(p, "sub-areas")).toEqual({ S1: "conflict" });
    expect(kind(p, "general-ledger").items[0].values?.subAreaId).toBeNull();
    expect(kind(p, "general-ledger").items[0].warnings?.[0]).toMatch(/left blank/);

    const twice = plan(["general-ledger"], {
      "account-groups": [grp(1, "CA", "Current Assets")],
      areas: [area],
      "sub-areas": [{ id: 6, code: "S1", areaId: 5, name: "East 1", shortName: "E1", isActive: true }],
      "general-ledger": [gl(100, "L1", "Ledger", 1, { subAreaId: 6 })],
    }, {
      "sub-areas": [{ id: 60, code: "Q2", areaId: 50, name: "East 1", shortName: "A", isActive: true }, { id: 61, code: "Q3", areaId: 51, name: "East 1", shortName: "B", isActive: true }],
    });
    expect(kind(twice, "general-ledger").items[0].warnings?.[0]).toMatch(/matches more than one record/);
  });

  it("allows the same child name under different parents, and matches a child inside its target parent only", () => {
    const source = {
      "account-groups": [grp(1, "CA", "Current Assets"), grp(2, "CL", "Current Liabilities", "LIABILITY")],
      "account-sub-groups": [sub(10, 1, "01", "General"), sub(11, 2, "01", "General")],
    };
    expect(kind(plan(["account-sub-groups"], source), "account-sub-groups").items.map((i) => i.status)).toEqual(["create", "create"]);
    const p = plan(["account-sub-groups"], source, {
      "account-groups": [grp(70, "X1", "Current Assets"), grp(71, "X2", "Current Liabilities", "LIABILITY")],
      "account-sub-groups": [sub(900, 70, "AS007", "General")],
    });
    expect(kind(p, "account-sub-groups").items.map((i) => [i.status, i.newCode ?? i.targetCode])).toEqual([["exists", "AS007"], ["create", "AS001"]]);
  });

  it("copies a master's flags and numbers as they are (except the code)", () => {
    const unit = (id: number, code: string, places: number): Row => ({ id, code, name: "Kilogram", description: null, decimalPlaces: places, isActive: true });
    const p = plan(["product-units"], { "product-units": [unit(1, "KG", 3)] });
    expect(kind(p, "product-units").items[0].values).toEqual({ code: "UN001", name: "Kilogram", description: null, decimalPlaces: 3, isActive: true });
    const clash = plan(["product-units"], { "product-units": [unit(1, "KG", 3)] }, { "product-units": [unit(9, "UN001", 0)] });
    expect(kind(clash, "product-units").items[0].reason).toMatch(/decimal places: target has 0, source has 3/);
  });

  it("refuses a copy that would create more than the limit", () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({ id: i + 1, code: `N${i}`, narration: `Text ${i}`, isActive: true }));
    expect(() => planCopy({ kinds: ["narrations"], source: { narrations: rows }, target: {}, maxRows: 4 })).toThrow(CopyTooLargeError);
  });

  it("numbers thousands of records without slowing down", () => {
    const rows = Array.from({ length: 5000 }, (_, i) => ({ id: i + 1, code: `N${i}`, narration: `Text ${i}`, isActive: true }));
    const t = Date.now();
    const p = planCopy({ kinds: ["narrations"], source: { narrations: rows }, target: { narrations: [{ id: 9e6, code: "NR0100", narration: "old", isActive: true }] } });
    expect(Date.now() - t).toBeLessThan(2000);
    expect(kind(p, "narrations").items[0].newCode).toBe("NR101");
    expect(kind(p, "narrations").items[4999].newCode).toBe("NR5100");
  });

  it("publicPlan leaves out the column values but keeps the new code", () => {
    const p = plan(["account-groups"], { "account-groups": [grp(1, "CA", "Current Assets")] });
    const pub = publicPlan(p);
    expect(pub.kinds[0].items[0]).not.toHaveProperty("values");
    expect(pub.kinds[0].items[0]).toMatchObject({ code: "CA", newCode: "AG001", status: "create" });
  });

  it("a second run against what the first one made finds everything already there", () => {
    const source = {
      "account-groups": [grp(1, "CA", "Current Assets")],
      "account-sub-groups": [sub(10, 1, "CASH", "Cash")],
      "general-ledger": [gl(100, "L1", "Cash in hand", 1, { accountSubGroupId: 10 })],
    };
    const first = plan(["general-ledger"], source);
    // what the database would hold after the first run: new codes, new ids
    const target = {
      "account-groups": [grp(501, "AG001", "Current Assets")],
      "account-sub-groups": [sub(601, 501, "AS001", "Cash")],
      "general-ledger": [gl(701, "GL001", "Cash in hand", 501, { accountSubGroupId: 601 })],
    };
    expect(first.totals.create).toBe(3);
    const second = plan(["general-ledger"], source, target);
    expect(second.totals).toEqual({ create: 0, exists: 3, conflict: 0, skipped: 0 });
  });
});
