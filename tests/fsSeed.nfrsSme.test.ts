// fs.seed: DB-free checks. The seed is resolved against synthetic IDs built from the real chart catalogue, then pushed through the
// real definition validator and statement engine.
import { describe, expect, it, vi } from "vitest";

// The service modules build a lazy Postgres client at import time (it never connects until a query runs, and these tests run none).
vi.hoisted(() => { process.env.DATABASE_URL ??= "postgres://unused@127.0.0.1:1/never_connected"; });
import { DEFAULT_GL_SETUP, GROUP_CATALOGUE, LEDGER_CATALOGUE, SUBGROUP_CATALOGUE } from "../server/services/companyDefaults";
import { validateDefinition } from "../server/services/statementTemplates";
import { buildStatement, type EngineInput, type EngineLedger, type EngineLine, type EngineLineResult } from "../server/services/statementEngine/index";
import { buildNfrsSmeDefinition, NFRS_SME_LINES, type SeedSelector, type SeedTarget } from "../server/db/seeds/fs.seed";

type Type = EngineLedger["accountType"];
const groupId = new Map(GROUP_CATALOGUE.map(([code], i) => [code, 100 + i]));
const groupType = new Map<string, Type>(GROUP_CATALOGUE.map(([code, , type]) => [code, type]));
const subId = new Map(SUBGROUP_CATALOGUE.map(([g, sub], i) => [`${g}/${sub}`, 1000 + i]));
const ledgerId = new Map(LEDGER_CATALOGUE.map(([code], i) => [code, i + 1]));
const FULL = (sel: SeedSelector): SeedTarget | null => {
  if ("role" in sel) return { glSetupRole: sel.role };
  if ("flag" in sel) return { accountFlag: sel.flag };
  if ("group" in sel) return groupId.has(sel.group) ? { accountGroupId: groupId.get(sel.group)! } : null;
  return subId.has(sel.sub) ? { accountSubGroupId: subId.get(sel.sub)! } : null;
};
const roleLedgerIds = Object.fromEntries(Object.entries(DEFAULT_GL_SETUP).map(([role, code]) => [role, ledgerId.get(code) ?? null]));

const definition = buildNfrsSmeDefinition(FULL);
const engineFor = (statement: "PL" | "BS") => {
  const ids = new Map<string, number>();
  const lines: EngineLine[] = definition.lines.filter((l) => l.statement === statement).map((l, i) => {
    ids.set(l.code, i + 1);
    return {
      id: i + 1, code: l.code, label: l.label, statement, parentLineId: null, sortOrder: l.sortOrder, lineType: l.lineType, nature: l.nature ?? null,
      role: l.role ?? null, allowedTypes: l.allowedTypes ?? [], showWhenZero: l.showWhenZero ?? false,
    };
  });
  definition.lines.filter((l) => l.statement === statement && l.parentCode).forEach((l) => { lines[ids.get(l.code)! - 1].parentLineId = ids.get(l.parentCode!)!; });
  const mappings = definition.mappings.filter((m) => m.statement === statement).map((m) => ({
    lineId: ids.get(m.lineCode)!,
    selector: m.accountGroupId ? { accountGroupId: m.accountGroupId } : m.accountSubGroupId ? { accountSubGroupId: m.accountSubGroupId }
      : m.glSetupRole ? { glSetupRole: m.glSetupRole } : { accountFlag: "IS_CASH_OR_BANK" as const },
  }));
  const formulas = definition.formulas.filter((f) => f.statement === statement).map((f) => ({ lineId: ids.get(f.lineCode)!, termLineId: ids.get(f.termCode)!, sign: f.sign, sortOrder: f.sortOrder }));
  return { statement, lines, mappings, formulas, roleLedgerIds } as Pick<EngineInput, "statement" | "lines" | "mappings" | "formulas" | "roleLedgerIds">;
};
const ledgersOf = (types: Type[], amountFor: (code: string, normal: "DEBIT" | "CREDIT") => string): EngineLedger[] =>
  LEDGER_CATALOGUE.filter(([, , g]) => types.includes(groupType.get(g)!)).map(([code, name, g, sub, normal, flags]) => ({
    id: ledgerId.get(code)!, code, name, accountGroupId: groupId.get(g)!, accountSubGroupId: subId.get(`${g}/${sub}`)!,
    accountType: groupType.get(g)!, isCashOrBank: !!flags.isCashOrBank, amount: amountFor(code, normal),
  }));
const amounts = (rows: EngineLineResult[], out = new Map<string, string | null>()) => { rows.forEach((r) => { out.set(r.code, r.amount); amounts(r.children, out); }); return out; };

describe("fs.seed — NFRS for SMEs template", () => {
  it("is a valid template definition with unique codes, roles and mapping targets", () => {
    expect(() => validateDefinition(definition)).not.toThrow();
    expect(new Set(NFRS_SME_LINES.map((l) => l.code)).size).toBe(NFRS_SME_LINES.length);
    expect(definition.lines.filter((l) => l.statement === "PL").length).toBeGreaterThan(10);
    expect(definition.lines.filter((l) => l.statement === "BS").length).toBeGreaterThan(20);
  });

  it("places every default-chart ledger on a line (zero unmapped, no type violations)", () => {
    for (const [statement, types] of [["PL", ["REVENUE", "EXPENSE"]], ["BS", ["ASSET", "LIABILITY", "EQUITY"]]] as const) {
      const ledgers = ledgersOf([...types], (_c, normal) => (normal === "DEBIT" ? "10.00" : "-10.00"));
      const out = buildStatement({ ...engineFor(statement), ledgers });
      expect(out.unmapped, `${statement} unmapped`).toEqual([]);
    }
  });

  it("reproduces hand-computed P&L figures; closing stock reduces cost and other income stays outside gross profit", () => {
    const bal: Record<string, string> = {
      GL020: "-1000", GL021: "50", GL050: "200", GL040: "600", GL041: "-40", GL043: "30", GL051: "-250", GL022: "-20",
      GL031: "100", GL036: "15", GL062: "25", GL030: "60",
    };
    const out = buildStatement({ ...engineFor("PL"), ledgers: ledgersOf(["REVENUE", "EXPENSE"], (code) => bal[code] ?? "0") });
    const v = amounts(out.rows);
    expect(v.get("PL.REV")).toBe("950.00");        // sales 1000 less returns 50
    expect(v.get("PL.COGS")).toBe("540.00");       // 200 + (600-40) + 30 - 250 closing stock
    expect(v.get("PL.GP")).toBe("410.00");
    expect(v.get("PL.OI")).toBe("20.00");
    expect(v.get("PL.ADM")).toBe("60.00");
    expect(v.get("PL.PBT")).toBe("230.00");
    expect(out.roles.PROFIT_FOR_PERIOD).toBe("230.00");
    expect(out.roles.GROSS_PROFIT).toBe("410.00");
    expect(out.unmapped).toEqual([]);
  });

  it("balances the Statement of Financial Position once the year's result is folded into the P&L ledger", () => {
    const bal: Record<string, string> = {
      GL001: "300", GL002: "500", GL003: "250", GL004: "400", GL070: "40", GL063: "1000", GL061: "-100",
      GL011: "-350", GL014: "-200", GL012: "-50", GL071: "-70", GL015: "-500",
      GL010: "-920", GL017: "30", GL018: "-100",
    };
    const out = buildStatement({
      ...engineFor("BS"), ledgers: ledgersOf(["ASSET", "LIABILITY", "EQUITY"], (code) => bal[code] ?? "0"),
      ledgerAdjustments: { [ledgerId.get("GL019")!]: "-230" }, // year's profit 230 credited to the GL Setup Profit & Loss ledger
    });
    const v = amounts(out.rows);
    expect(v.get("BS.NCA.PPE")).toBe("900.00");    // accumulated depreciation nets inside the Fixed Assets group
    expect(v.get("BS.CA.CASH")).toBe("800.00");    // cash flag + cash/bank subgroups, counted once
    expect(v.get("BS.CA.INV")).toBe("250.00");
    expect(v.get("BS.CA.OTH")).toBe("40.00");
    expect(v.get("BS.EQ.RES")).toBe("300.00");     // 100 retained - 30 drawings + 230 result
    expect(v.get("BS.TA")).toBe("2390.00");
    expect(v.get("BS.TEL")).toBe("2390.00");
    expect(out.roles.TOTAL_ASSETS).toBe(out.roles.TOTAL_EQUITY_AND_LIABILITIES);
    expect(out.unmapped).toEqual([]);
  });

  it("maps by catalogue code, so a small new-company chart still yields a valid template (missing groups are skipped)", () => {
    const small = buildNfrsSmeDefinition((sel) => ("group" in sel || "sub" in sel ? null : FULL(sel)));
    expect(() => validateDefinition(small)).not.toThrow();
    expect(small.mappings.every((m) => m.glSetupRole || m.accountFlag)).toBe(true);
  });

  it("never selects by name: every selector is a catalogue code, role or flag that exists", () => {
    for (const line of NFRS_SME_LINES) for (const sel of line.map ?? []) {
      if ("group" in sel) expect(groupId.has(sel.group), sel.group).toBe(true);
      if ("sub" in sel) expect(subId.has(sel.sub), sel.sub).toBe(true);
      if ("role" in sel) expect(Object.keys(DEFAULT_GL_SETUP)).toContain(sel.role);
    }
  });
});
