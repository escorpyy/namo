import { beforeAll, describe, expect, it } from "vitest";
import type { StatementTemplateDefinition as Def } from "../src/api";
import {
  addAccountRow, addHeading, addSpecial, autoBuild, autoBuildExact, availableTerms, canIndent, evaluateTerms, flatten, indentRow, insertTotal, kindOf, linesOf, moveRow,
  normalize, outdentRow, removeRow, setChildSign, setTerms, signOfChild, termsOf, toggleShowTotal, unplacedAccounts, type Chart,
} from "../src/lib/statementTree";

// The server validator is the source of truth for what may be saved. It only needs the module to load (no database call is made).
let validate: (def: any) => unknown;
beforeAll(async () => {
  process.env.DATABASE_URL ??= "postgres://test:test@localhost:5432/namoerp_test";
  validate = (await import("../server/services/statementTemplates")).validateDefinition;
});

const chart: Chart = {
  groups: [
    { id: 1, code: "AG001", name: "Current Assets", type: "ASSET" },
    { id: 2, code: "AG002", name: "Fixed Assets", type: "ASSET" },
    { id: 3, code: "AG003", name: "Current Liabilities", type: "LIABILITY" },
    { id: 4, code: "AG004", name: "Capital", type: "EQUITY" },
    { id: 5, code: "AG005", name: "Direct Income", type: "REVENUE" },
    { id: 6, code: "AG006", name: "Direct Expenses", type: "EXPENSE" },
    { id: 7, code: "AG007", name: "Indirect Expenses", type: "EXPENSE" },
  ],
  subgroups: [
    { id: 11, code: "SG1", name: "Sundry Debtors", groupId: 1 },
    { id: 12, code: "SG2", name: "Bank Accounts", groupId: 1 },
    { id: 51, code: "SG3", name: "Sales Accounts", groupId: 5 },
    { id: 61, code: "SG4", name: "Purchase Accounts", groupId: 6 },
  ],
};
const empty = (): Def => ({ lines: [], formulas: [], mappings: [] });
const labels = (def: Def, st: "PL" | "BS") => flatten(def, st).map((r) => `${"  ".repeat(r.depth)}${r.line.label}`);
/** Same arithmetic the engine does, over ledger-less group values, to check formulas end to end. */
function evaluate(def: Def, st: "PL" | "BS", leaf: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  const lines = linesOf(def, st);
  const calc = (code: string): number => {
    if (code in out) return out[code];
    const l = lines.find((x) => x.code === code)!;
    out[code] = l.lineType === "COMPUTED" ? def.formulas.filter((f) => f.statement === st && f.lineCode === code).reduce((s, f) => s + f.sign * calc(f.termCode), 0) : leaf[code] ?? 0;
    return out[code];
  };
  lines.forEach((l) => calc(l.code));
  return out;
}

describe("auto build", () => {
  for (const st of ["PL", "BS"] as const) {
    it(`${st}: produces a layout the server accepts`, () => {
      const def = autoBuild(empty(), st, chart);
      expect(linesOf(def, st).length).toBeGreaterThan(3);
      expect(() => validate(def)).not.toThrow();
    });
  }

  it("PL: groups with subgroups add up their subgroups plus an 'Other' remainder; stock rows sit under expenses", () => {
    const def = autoBuild(empty(), "PL", chart);
    const tree = labels(def, "PL");
    expect(tree).toContain("Income");
    expect(tree).toContain("  Direct Income");
    expect(tree).toContain("    Sales Accounts");
    expect(tree).toContain("    Other Direct Income");
    expect(tree).toContain("  Opening Stock");
    expect(tree).toContain("  Closing Stock");
    expect(tree.at(-1)).toBe("Net Profit / (Loss)");
    const direct = linesOf(def, "PL").find((l) => l.label === "Direct Income")!;
    expect(kindOf(def, direct)).toBe("rollup");
    expect(termsOf(def, "PL", direct.code)).toHaveLength(2);
  });

  it("PL: closing stock reduces expenses and net profit = income − expenses", () => {
    const def = autoBuild(empty(), "PL", chart);
    const by = (label: string) => linesOf(def, "PL").find((l) => l.label === label)!.code;
    const leaf = { [by("Sales Accounts")]: 1000, [by("Purchase Accounts")]: 400, [by("Opening Stock")]: 100, [by("Closing Stock")]: 150, [by("Indirect Expenses")]: 50 };
    const v = evaluate(def, "PL", leaf);
    expect(v[by("Expenses")]).toBe(400 + 100 - 150 + 50);
    expect(v[by("Net Profit / (Loss)")]).toBe(1000 - 400);
  });

  it("BS: sections, profit row inside equity, and a combined total", () => {
    const def = autoBuild(empty(), "BS", chart);
    const tree = labels(def, "BS");
    expect(tree).toContain("Assets");
    expect(tree).toContain("  Profit for the period");
    expect(tree.at(-1)).toBe("Total Equity & Liabilities");
    const profit = linesOf(def, "BS").find((l) => l.role === "PROFIT_FOR_PERIOD")!;
    expect(kindOf(def, profit)).toBe("builtin");
  });

  it("only replaces the statement it is asked for", () => {
    const pl = autoBuild(empty(), "PL", chart);
    const both = autoBuild(pl, "BS", chart);
    expect(linesOf(both, "PL")).toEqual(linesOf(pl, "PL"));
    expect(linesOf(both, "BS").length).toBeGreaterThan(0);
    expect(() => validate(both)).not.toThrow();
  });

  it("leaves nothing unplaced after building", () => {
    const def = autoBuild(empty(), "PL", chart);
    expect(unplacedAccounts(def, "PL", chart)).toEqual([]);
  });

  it("exact hierarchy creates semantic headings, subgroup amounts, account totals, and a master total", () => {
    const def = autoBuildExact(empty(), "PL", chart, { groupIds: [5, 6] });
    const lines = linesOf(def, "PL");
    expect(flatten(def, "PL").map((row) => row.line.code)).toEqual(["AM", "A1", "A1.1", "A1.2", "AT", "B1", "B1.1", "B1.2", "BT", "AMT"]);
    expect(lines.find((line) => line.code === "AM")?.role).toBe("MASTER_GROUP");
    expect(lines.find((line) => line.code === "A1")?.role).toBe("ACCOUNT_GROUP");
    expect(lines.find((line) => line.code === "A1.1")?.role).toBe("SUBGROUP");
    expect(lines.find((line) => line.code === "A1.1")?.lineType).toBe("MAPPED");
    expect(lines.find((line) => line.code === "AT")?.role).toBe("ACCOUNT_GROUP_TOTAL");
    expect(lines.find((line) => line.code === "BT")?.role).toBe("ACCOUNT_GROUP_TOTAL");
    expect(lines.find((line) => line.code === "AMT")?.role).toBe("MASTER_GROUP_TOTAL");
    expect(termsOf(def, "PL", "AT").map((term) => term.code)).toEqual(["A1.1", "A1.2"]);
    expect(termsOf(def, "PL", "BT").map((term) => term.code)).toEqual(["B1.1", "B1.2"]);
    expect(termsOf(def, "PL", "AMT").map((term) => term.code)).toEqual(["AT", "BT"]);
    expect(() => validate(def)).not.toThrow();
  });

  it("exact hierarchy claims ledgers that sit directly under a group with subgroups", () => {
    const def = autoBuildExact(empty(), "PL", chart, { groupIds: [5] });
    expect(def.mappings.find((m) => m.lineCode === "A1.2")?.accountGroupId).toBe(5);
    expect(linesOf(def, "PL").find((l) => l.code === "A1.2")?.showWhenZero).toBe(false);
  });

  it("exact hierarchy P&L result is revenue minus expenses", () => {
    const def = autoBuildExact(empty(), "PL", chart);
    const amounts: Record<string, number> = {};
    for (const row of linesOf(def, "PL").filter((l) => l.lineType === "MAPPED")) amounts[row.code] = row.allowedTypes?.[0] === "REVENUE" ? 900 : 100;
    const expected = linesOf(def, "PL").filter((l) => l.lineType === "MAPPED").reduce((sum, l) => sum + (l.allowedTypes?.[0] === "REVENUE" ? 900 : -100), 0);
    expect(evaluate(def, "PL", amounts).AMT).toBe(expected);
  });
});

describe("insert total", () => {
  const base = () => autoBuild(empty(), "PL", chart);

  it("creates a named total from + and − rows, in the chosen place, and the server accepts it", () => {
    const def = base();
    const code = (label: string) => linesOf(def, "PL").find((l) => l.label === label)!.code;
    const r = insertTotal(def, "PL", "Gross Profit", [{ code: code("Direct Income"), sign: 1 }, { code: code("Direct Expenses"), sign: -1 }], code("Income"));
    expect(() => validate(r.def)).not.toThrow();
    const rows = labels(r.def, "PL");
    expect(rows.indexOf("Gross Profit")).toBe(rows.indexOf("Income") + flatten(r.def, "PL").filter((x) => x.depth > 0 && rows.indexOf(`${"  ".repeat(x.depth)}${x.line.label}`) < rows.indexOf("Gross Profit")).length + 1);
    const v = evaluate(r.def, "PL", { [code("Sales Accounts")]: 900, [code("Purchase Accounts")]: 300 });
    expect(v[r.code]).toBe(600);
  });

  it("totals can use earlier totals (calculated fields) but never themselves or anything that depends on them", () => {
    let def = base();
    const code = (label: string) => linesOf(def, "PL").find((l) => l.label === label)!.code;
    const gp = insertTotal(def, "PL", "Gross Profit", [{ code: code("Income"), sign: 1 }], null);
    def = gp.def;
    const np = insertTotal(def, "PL", "Operating Profit", [{ code: gp.code, sign: 1 }, { code: code("Indirect Expenses"), sign: -1 }], null);
    def = np.def;
    expect(availableTerms(def, "PL", np.code).some((r) => r.line.code === gp.code)).toBe(true);
    expect(availableTerms(def, "PL", gp.code).some((r) => r.line.code === np.code)).toBe(false);
    expect(availableTerms(def, "PL", gp.code).some((r) => r.line.code === gp.code)).toBe(false);
    // Trying to force a loop is ignored rather than saved.
    const looped = setTerms(def, "PL", gp.code, [{ code: np.code, sign: 1 }]);
    expect(termsOf(looped, "PL", gp.code)).toEqual([]);
    expect(() => validate(def)).not.toThrow();
  });

  it("evaluates a total's preview from known row values", () => {
    expect(evaluateTerms([{ code: "a", sign: 1 }, { code: "b", sign: -1 }], { a: "100.50", b: "40.25" })).toBe(60.25);
    expect(evaluateTerms([{ code: "a", sign: 1 }], {})).toBeNull();
  });
});

describe("editing rows", () => {
  it("indent, outdent and delete keep roll-up totals and the server validation correct", () => {
    let def = autoBuild(empty(), "BS", chart);
    const code = (label: string) => linesOf(def, "BS").find((l) => l.label === label)!.code;
    const fixed = code("Fixed Assets"), assets = code("Assets");
    expect(termsOf(def, "BS", assets).map((t) => t.code)).toContain(fixed);
    def = outdentRow(def, "BS", fixed);
    expect(termsOf(def, "BS", assets).map((t) => t.code)).not.toContain(fixed);
    expect(() => validate(def)).not.toThrow();
    expect(canIndent(def, "BS", fixed)).toBe(true);
    def = indentRow(def, "BS", fixed);
    expect(termsOf(def, "BS", assets).map((t) => t.code)).toContain(fixed);
    def = removeRow(def, "BS", fixed);
    expect(linesOf(def, "BS").some((l) => l.code === fixed)).toBe(false);
    expect(def.mappings.some((m) => m.lineCode === fixed)).toBe(false);
    expect(() => validate(def)).not.toThrow();
  });

  it("moving a row up and down changes order only", () => {
    let def = autoBuild(empty(), "BS", chart);
    const code = (label: string) => linesOf(def, "BS").find((l) => l.label === label)!.code;
    const before = labels(def, "BS");
    def = moveRow(def, "BS", code("Fixed Assets"), -1);
    const after = labels(def, "BS");
    expect(after.indexOf("  Fixed Assets")).toBeLessThan(after.indexOf("  Current Assets"));
    expect([...after].sort()).toEqual([...before].sort());
  });

  it("a section can switch between title-only and showing a total", () => {
    let def = addHeading(empty(), "PL", "Notes", null).def;
    const h = linesOf(def, "PL")[0].code;
    expect(kindOf(def, linesOf(def, "PL")[0])).toBe("heading");
    def = toggleShowTotal(def, "PL", h);
    expect(kindOf(def, linesOf(def, "PL")[0])).toBe("total");
    def = toggleShowTotal(def, "PL", h);
    expect(kindOf(def, linesOf(def, "PL")[0])).toBe("heading");
    expect(() => validate(def)).not.toThrow();
  });

  it("flipping a nested row's sign changes the section total", () => {
    let def = autoBuild(empty(), "PL", chart);
    const by = (label: string) => linesOf(def, "PL").find((l) => l.label === label)!.code;
    const closing = by("Closing Stock");
    expect(signOfChild(def, "PL", closing)).toBe(-1);
    def = setChildSign(def, "PL", closing, 1);
    expect(evaluate(def, "PL", { [closing]: 10 })[by("Expenses")]).toBe(10);
  });

  it("a ledger group or subgroup can be placed once per statement", () => {
    let def = addHeading(empty(), "BS", "Assets", null).def;
    const first = addAccountRow(def, "BS", chart, [{ kind: "subgroup", id: 11 }], null)!;
    def = first.def;
    expect(addAccountRow(def, "BS", chart, [{ kind: "subgroup", id: 11 }], null)).toBeNull();
    const row = linesOf(def, "BS").find((l) => l.code === first.code)!;
    expect(row.nature).toBe("DEBIT");
    expect(row.allowedTypes).toEqual(["ASSET"]);
    expect(() => validate(def)).not.toThrow();
  });

  it("built-in rows can be added once and are valid", () => {
    let def = empty();
    const stock = addSpecial(def, "PL", "OPENING_STOCK", null)!;
    def = stock.def;
    expect(addSpecial(def, "PL", "OPENING_STOCK", null)).toBeNull();
    expect(addSpecial(def, "PL", "CASH_BANK", null)).toBeNull(); // balance-sheet only
    expect(() => validate(def)).not.toThrow();
    expect(() => validate(normalize(def, "PL"))).not.toThrow();
  });
});

describe("end to end with the real engine", () => {
  it("auto-built P&L: stock ledgers use their own rows, so closing stock never inflates income", async () => {
    const { buildStatement } = await import("../server/services/statementEngine/index");
    const def = autoBuild(empty(), "PL", chart);
    const lines = linesOf(def, "PL");
    const id = new Map(lines.map((l, i) => [l.code, i + 1]));
    const engineLines = lines.map((l) => ({ id: id.get(l.code)!, code: l.code, label: l.label, statement: "PL" as const, parentLineId: l.parentCode ? id.get(l.parentCode)! : null, sortOrder: l.sortOrder, lineType: l.lineType, nature: l.nature ?? null, role: l.role ?? null, allowedTypes: l.allowedTypes ?? [], showWhenZero: l.showWhenZero ?? false }));
    const mappings = def.mappings.map((m) => ({
      lineId: id.get(m.lineCode)!,
      selector: m.accountGroupId != null ? { accountGroupId: m.accountGroupId } : m.accountSubGroupId != null ? { accountSubGroupId: m.accountSubGroupId } : { glSetupRole: m.glSetupRole!, fallbackGeneralLedgerId: null },
    }));
    const formulas = def.formulas.filter((f) => f.statement === "PL").map((f) => ({ lineId: id.get(f.lineCode)!, termLineId: id.get(f.termCode)!, sign: f.sign, sortOrder: f.sortOrder }));
    const L = (idn: number, accountGroupId: number, accountSubGroupId: number | null, accountType: "REVENUE" | "EXPENSE", amount: string) => ({ id: idn, code: `GL${idn}`, name: `GL${idn}`, accountGroupId, accountSubGroupId, accountType, isCashOrBank: false, amount });
    const out = buildStatement({
      statement: "PL", lines: engineLines, mappings, formulas,
      // debit-positive: income is negative
      ledgers: [L(1, 5, 51, "REVENUE", "-1000.00"), L(2, 6, 61, "EXPENSE", "400.00"), L(3, 6, 61, "EXPENSE", "100.00"), L(4, 5, 51, "REVENUE", "-150.00"), L(5, 7, null, "EXPENSE", "50.00")],
      roleLedgerIds: { OPENING_STOCK_PL: 3, CLOSING_STOCK_PL: 4 },
    });
    const amounts = new Map<string, string | null>();
    const walk = (rows: typeof out.rows) => rows.forEach((r) => { amounts.set(r.label, r.amount); walk(r.children); });
    walk(out.rows);
    expect(out.unmapped).toEqual([]);
    expect(amounts.get("Income")).toBe("1000.00");
    expect(amounts.get("Opening Stock")).toBe("100.00");
    expect(amounts.get("Closing Stock")).toBe("150.00");
    expect(amounts.get("Expenses")).toBe("400.00");
    expect(amounts.get("Net Profit / (Loss)")).toBe("600.00");
  });
});
