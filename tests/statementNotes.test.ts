import { describe, expect, it, vi } from "vitest";
vi.mock("../server/db", () => ({ db: {} }));
import { validateDefinition } from "../server/services/statementTemplates";

const base = (notes: any[]) => validateDefinition({ lines: [], formulas: [], mappings: [], notes });

describe("statement Notes to the Accounts definitions", () => {
  it("normalizes comma and bracket amounts for current and previous periods", () => {
    const result = base([{ reference: "7", title: "Property, plant and equipment", ledgers: [{ name: "Land", currentValue: "1,250.50", previousValue: "(250.25)" }] }]);
    expect(result.notes[0].ledgers[0].currentValue).toBe("1250.5");
    expect(result.notes[0].ledgers[0].previousValue).toBe("-250.25");
  });

  it("allows multiple unreferenced notes but rejects duplicate references", () => {
    expect(() => base([
      { reference: "", title: "Draft one", ledgers: [{ name: "Ledger", currentValue: "0", previousValue: "0" }] },
      { reference: "", title: "Draft two", ledgers: [{ name: "Ledger", currentValue: "0", previousValue: "0" }] },
    ])).not.toThrow();
    expect(() => base([
      { reference: "7", title: "First", ledgers: [{ name: "Ledger", currentValue: "0", previousValue: "0" }] },
      { reference: "7", title: "Second", ledgers: [{ name: "Ledger", currentValue: "0", previousValue: "0" }] },
    ])).toThrow(/Duplicate note reference/);
  });

  it("rejects malformed ledger amounts instead of silently changing them", () => {
    expect(() => base([{ reference: "8", title: "Tax", ledgers: [{ name: "Current tax", currentValue: "not-a-number", previousValue: "0" }] }])).toThrow(/valid number/);
  });

  it("accepts note references on any statement line for cross-statement usage", () => {
    expect(() => validateDefinition({
      lines: [{ statement: "CFS", code: "TAX", label: "Tax payments", sortOrder: 1, lineType: "MAPPED", nature: "DEBIT", allowedTypes: ["EXPENSE"], noteNo: "8" }],
      formulas: [], mappings: [], notes: [{ reference: "8", title: "Tax", ledgers: [{ name: "Current tax", currentValue: "10", previousValue: "9" }] }],
    })).not.toThrow();
  });
});
