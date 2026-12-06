import { describe, expect, it } from "vitest";
import { buildNotes, finalisationChecks } from "../src/lib/statementNotes";
import { statementWorkbook } from "../src/lib/statementExcel";
import { buildStatement } from "../server/services/statementEngine";

const base = { statement: "BS" as const, sortOrder: 0, role: null, showWhenZero: true };
const lines = [
  { ...base, id: 1, code: "A", label: "Assets", parentLineId: null, lineType: "HEADING" as const, nature: null, allowedTypes: [], noteNo: "1" },
  { ...base, id: 2, code: "A1", label: "Debtors", parentLineId: 1, lineType: "MAPPED" as const, nature: "DEBIT" as const, allowedTypes: ["ASSET" as const], noteNo: "1" },
];
const run = (amount: string) => buildStatement({ statement: "BS", lines, formulas: [], mappings: [{ lineId: 2, selector: { accountGroupId: 7 } }],
  ledgers: [{ id: 10, code: "100", name: "Ram", accountGroupId: 7, accountSubGroupId: null, accountType: "ASSET", isCashOrBank: false, amount }], roleLedgerIds: {} });

describe("notes, checks and Excel", () => {
  it("lists the ledgers behind a line and counts each once under nested note numbers", () => {
    const [note] = buildNotes(run("150").rows, run("90").rows);
    expect(run("150").rows[0].children[0].ledgers).toEqual([{ id: 10, code: "100", name: "Ram", amount: "150.00" }]);
    expect([note.total, note.faceTotal, note.previousTotal, note.items.length]).toEqual([150, 150, 90, 1]);
  });

  it("flags what is not ready, and never passes a check it could not run", () => {
    const notes = buildNotes(run("150").rows);
    const checks = finalisationChecks({ statement: "BS", unmapped: 2, notes, typed: [{ reference: "1", title: "x", sortOrder: 0, ledgers: [{ name: "y", currentValue: "100", previousValue: "0", sortOrder: 0 }] }], cashDifference: null });
    expect(checks.filter((c) => !c.ok).map((c) => c.label)).toEqual(["Every ledger is on a line", "Balance Sheet balances", "Typed notes match the books", "Cash flow agrees with cash and bank"]);
  });

  it("writes an Excel file", () => {
    const output = run("150");
    const report: any = { ...output, template: { name: "T" }, periodMode: "AS_OF_END", from: "2026-01-01", to: "2026-02-01", fiscalYear: "82/83" };
    const bytes = statementWorkbook(report, null, buildNotes(output.rows), []);
    expect(String.fromCharCode(bytes[0], bytes[1])).toBe("PK");
  });
});
