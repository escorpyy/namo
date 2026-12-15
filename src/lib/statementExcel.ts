import type { StatementEngineLineResult as Row, StatementTemplateReport } from "../api";
import type { BuiltNote, CheckItem } from "./statementNotes";
import { buildXlsx, type XCell, type XSheet } from "./xlsx";

const num = (v: string | null | undefined): XCell => (v == null ? { s: "text" } : { v: Number(v), s: "money" });
const text = (v: string, s: XCell["s"] = "text"): XCell => ({ v, s });
const flatten = (rows: Row[]): Row[] => rows.flatMap((row) => [row, ...flatten(row.children)]);

export function statementWorkbook(report: StatementTemplateReport, previous: StatementTemplateReport | null, notes: BuiltNote[], checks: CheckItem[]): Uint8Array {
  const name = report.statement === "PL" ? "Profit and Loss" : "Balance Sheet";
  const before = new Map(previous ? flatten(previous.rows).map((r) => [r.code, r.amount]) : []);
  const head = (...cells: string[]) => cells.map((c) => text(c, "head"));
  const rows: (XCell | null)[][] = [
    [text(report.template.name, "title")],
    [text(`${name} · ${report.periodMode === "AS_OF_END" ? `As at ${report.to}` : `${report.from} to ${report.to}`} · FY ${report.fiscalYear}`, "center")],
    head("Particulars", "Note", "Current", ...(previous ? ["Previous year"] : [])),
  ];
  const walk = (items: Row[], depth: number) => items.forEach((row) => {
    if (row.visible) {
      const total = !!row.role?.includes("TOTAL") || row.lineType === "HEADING";
      const money = (v: string | null | undefined): XCell => { const cell = num(v); return total ? { ...cell, s: v == null ? "totalText" : "totalMoney" } : cell; };
      rows.push([text(`${"    ".repeat(depth)}${row.label}`, total ? "totalText" : "text"), text(row.noteNo ?? ""), money(row.amount), ...(previous ? [money(before.get(row.code))] : [])]);
    }
    walk(row.children, depth + 1);
  });
  walk(report.rows, 0);
  const columns = previous ? 4 : 3;
  const sheets: XSheet[] = [{ name, widths: [55, 8, 18, 18].slice(0, columns), rows, merges: [`A1:${"ABCD"[columns - 1]}1`, `A2:${"ABCD"[columns - 1]}2`] }];
  if (notes.length) sheets.push({
    name: "Notes", widths: [55, 18, 18], merges: [],
    rows: notes.flatMap((note) => [
      head(`Note ${note.reference}: ${note.title}`, "Current", ...(previous ? ["Previous year"] : [])),
      ...note.items.map((i) => [text(`${i.name} (${i.code})`), { v: i.current, s: "money" } as XCell, ...(previous ? [{ v: i.previous, s: "money" } as XCell] : [])]),
      [text("Total", "totalText"), { v: note.total, s: "totalMoney" } as XCell, ...(previous ? [{ v: note.previousTotal, s: "totalMoney" } as XCell] : [])],
      [],
    ]),
  });
  sheets.push({
    name: "Checks", widths: [40, 10, 70], merges: [],
    rows: [head("Check", "Result", "Detail"), ...checks.map((c) => [text(c.label), text(c.ok ? "OK" : "CHECK"), text(c.detail)]), [], head("Unmapped ledger", "", "Amount"), ...report.unmapped.map((u) => [text(`${u.name} (${u.code})`), text(""), num(u.amount)])],
  });
  return buildXlsx(sheets);
}
