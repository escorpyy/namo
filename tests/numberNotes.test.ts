import { describe, expect, it } from "vitest";
import { notesHtml, numberNotes } from "../src/lib/statementNotes";
import { autoBuildExact, type Chart } from "../src/lib/statementTree";
import type { StatementTemplateDefinition as Def } from "../src/api";

const chart: Chart = {
  groups: [{ id: 1, code: "1", name: "Current Assets", type: "ASSET" }, { id: 2, code: "2", name: "Sales", type: "REVENUE" }],
  subgroups: [{ id: 11, code: "11", name: "Debtors", groupId: 1 }],
};
const empty: Def = { lines: [], formulas: [], mappings: [], notes: [] };
const built = () => autoBuildExact(autoBuildExact(empty, "BS", chart), "PL", chart);

describe("automatic note numbers", () => {
  it("gives each subgroup one note, Balance Sheet first, and is stable on a second run", () => {
    const first = numberNotes(built());
    expect(first.def.lines.filter((l) => l.noteNo).map((l) => [l.statement, l.label, l.noteNo])).toEqual(
      expect.arrayContaining([["BS", "Debtors", "1"], ["BS", "Other Current Assets", "2"], ["PL", "Sales", "3"]]));
    expect(first.def.lines.filter((l) => l.noteNo).every((l) => l.role === "SUBGROUP")).toBe(true);
    expect(first.added).toBe(3);
    expect(numberNotes(first.def).added).toBe(0);
  });

  it("keeps existing numbers and continues after the highest", () => {
    const def = built();
    const lines = def.lines.map((l) => (l.statement === "BS" && l.label === "Debtors" ? { ...l, noteNo: "8.2" } : l));
    const result = numberNotes({ ...def, lines });
    expect(result.def.lines.filter((l) => l.noteNo).map((l) => l.noteNo).sort()).toEqual(["10", "8.2", "9"]);
  });

  it("prints notes with an anchor and escapes names", () => {
    const html = notesHtml([{ reference: "8.2", title: "A <b>", items: [], total: 1, previousTotal: 0, faceTotal: 1 }], false);
    expect(html).toContain('id="note-8-2"');
    expect(html).toContain("A &lt;b&gt;");
  });
});
