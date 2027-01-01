import { useEffect, useMemo, useState } from "react";
import { ListOrdered, MoreHorizontal, RotateCw } from "lucide-react";
import { masterApi, statementTemplatesApi, type StatementEngineLineResult, type StatementTemplateDefinition as Def, type StatementTemplateStatement } from "../../api";
import { previousYearPeriod } from "../../lib/comparativePeriod";
import { buildNotes, noteAnchor, numberNotes, type NoteItem } from "../../lib/statementNotes";
import { addAccountRow, addTargets, updateRow, type Chart } from "../../lib/statementTree";

type Props = {
  companyId: number; templateId: number; active: boolean; branchId: number | "all"; fyCode: string; fyStart: string; fyEnd: string;
  definition: Def; chart: Chart; savedKey: string; dirty: boolean; readOnly: boolean; focus: string | null;
  onChange: (next: Def) => void; onGoToLine: (statement: StatementTemplateStatement, code: string) => void;
};
type Rows = StatementEngineLineResult[];
const money = (v: number) => v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Notes whose figures are the ledgers behind every Profit & Loss and Balance Sheet line carrying that note number. */
export function LinkedNotes(p: Props) {
  const [data, setData] = useState<{ current: Rows; previous: Rows | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [dragItem, setDragItem] = useState<NoteItem | null>(null);
  const [menu, setMenu] = useState<{ item: NoteItem; x: number; y: number } | null>(null);

  useEffect(() => {
    if (!p.active) { setData(null); return; }
    let live = true;
    setBusy(true); setError("");
    const run = (period: { fiscalYear: string; from: string; to: string }) => Promise.all((["BS", "PL"] as const).map((statement) =>
      statementTemplatesApi.report({ companyId: p.companyId, templateId: p.templateId, branchId: p.branchId, statement, ...period }).then((report) => {
        const tag = (rows: Rows): Rows => rows.map((row) => ({ ...row, statement, children: tag(row.children) }));
        return tag(report.rows);
      }))).then((reports) => reports.flatMap((r) => r));
    const current = run({ fiscalYear: p.fyCode, from: p.fyStart.slice(0, 10), to: p.fyEnd.slice(0, 10) });
    // No earlier year, or one that cannot be run, just means no comparative column.
    const previous = masterApi("fiscal-years").list(p.companyId).then((years) => {
      const period = previousYearPeriod(years.map((y) => ({ code: String(y.code), startDate: String(y.startDate), endDate: String(y.endDate) })), p.fyStart, p.fyEnd, p.fyStart, p.fyEnd);
      return period ? run(period) : null;
    }).catch(() => null);
    Promise.all([current, previous]).then(([c, o]) => { if (live) setData({ current: c, previous: o }); })
      .catch((e: Error) => { if (live) { setData(null); setError(e.message || "Could not work out the notes."); } })
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [p.companyId, p.templateId, p.active, p.branchId, p.fyCode, p.fyStart, p.fyEnd, p.savedKey, tick]);

  const notes = useMemo(() => (data ? buildNotes(data.current, data.previous ?? [], { onlySubgroups: true }) : []), [data]);
  useEffect(() => {
    if (!p.focus || !data) return;
    setOpen((now) => ({ ...now, [p.focus!]: true }));
    setTimeout(() => document.getElementById(noteAnchor(p.focus!))?.scrollIntoView({ block: "start" }), 0);
  }, [p.focus, data]);

  const numbered = numberNotes(p.definition);
  const hasPrevious = !!data?.previous;
  const noteReferences = useMemo(() => [...new Set([...notes.map((note) => note.reference), ...p.definition.notes.map((note) => note.reference.trim()).filter(Boolean)])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), [notes, p.definition.notes]);
  const moveLedger = (item: NoteItem, reference: string, reverse = false) => {
    if (p.readOnly || !item.statement || !reference.trim()) return;
    const statement = item.statement;
    let next: Def = { ...p.definition, mappings: p.definition.mappings.filter((mapping) => !(mapping.statement === statement && mapping.generalLedgerId === item.id)) };
    const destination = next.lines.filter((line) => line.statement === statement && line.noteNo?.trim() === reference.trim() && line.role === "SUBGROUP").at(-1);
    if (destination && !reverse) {
      next = addTargets(next, statement, p.chart, destination.code, [{ kind: "ledger", id: item.id }]);
    } else {
      const added = addAccountRow(next, statement, p.chart, [{ kind: "ledger", id: item.id }], destination?.code ?? null, item.name);
      if (!added) return;
      next = updateRow(added.def, statement, added.code, { noteNo: reference.trim() });
      next = { ...next, lines: next.lines.map((line) => line.statement === statement && line.code === added.code ? { ...line, role: "SUBGROUP", ...(reverse ? { nature: line.nature === "CREDIT" ? "DEBIT" : "CREDIT" } : {}) } : line) };
    }
    p.onChange(next); setMenu(null); setDragItem(null);
  };
  const promptMove = (item: NoteItem, reverse = false) => {
    const reference = window.prompt(`Move ${item.code} to note number:`, noteReferences[0] ?? "");
    if (reference?.trim()) moveLedger(item, reference.trim(), reverse);
  };
  return <section className="space-y-2" aria-label="Linked notes">
    <div className="flex flex-wrap items-center gap-2 rounded border bg-white px-3 py-2">
      <div className="mr-auto"><h2 className="text-sm font-semibold text-slate-900">Notes to Accounts</h2><p className="text-[11px] text-slate-500">Amounts come from the ledgers behind each line that has a note number · FY {p.fyCode}</p></div>
      {!p.readOnly && numbered.added > 0 && <button type="button" className="btn btn-primary" onClick={() => p.onChange(numbered.def)}><ListOrdered size={14} />Number {numbered.added} more line{numbered.added === 1 ? "" : "s"}</button>}
      <button type="button" className="btn" disabled={busy || !p.active} onClick={() => setTick((v) => v + 1)}><RotateCw size={14} className={busy ? "animate-spin" : ""} />Refresh</button>
    </div>
    {p.dirty && <p className="rounded border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-900">Amounts are from the last saved layout. Save to include your changes.</p>}
    {error && <p role="alert" className="rounded border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs text-rose-700">{error}</p>}
    {p.focus && data && !notes.some((n) => n.reference === p.focus) && <p role="status" className="rounded border border-cyan-200 bg-cyan-50 px-3 py-1.5 text-xs text-cyan-900">Note {p.focus} has no amounts in the saved layout yet, so there is nothing to list.</p>}
    {!p.active ? <p className="rounded border border-dashed bg-white p-6 text-center text-sm text-slate-500">Activate this template to see its notes.</p>
      : data && !notes.length ? <p className="rounded border border-dashed bg-white p-6 text-center text-sm text-slate-500">No line with a note number has an amount yet.{p.readOnly ? " Customise the template to add note numbers." : ""}</p>
      : notes.map((note) => {
        const typed = p.definition.notes.find((n) => n.reference.trim() === note.reference);
        const lines = p.definition.lines.filter((l) => (l.statement === "PL" || l.statement === "BS") && l.noteNo?.trim() === note.reference);
        const agrees = Math.abs(note.total - note.faceTotal) < 0.005;
        const isOpen = !!open[note.reference];
        return <article key={note.reference} id={noteAnchor(note.reference)} className={`rounded border bg-white ${dragItem ? "border-dashed border-cyan-400" : ""}`} onDragOver={(event) => { if (dragItem) event.preventDefault(); }} onDrop={(event) => { event.preventDefault(); if (dragItem) moveLedger(dragItem, note.reference); }}>
          <button type="button" className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-blue-50" aria-expanded={isOpen} onClick={() => setOpen((now) => ({ ...now, [note.reference]: !isOpen }))}>
            <span className="w-16 shrink-0 font-semibold text-slate-900">Note {note.reference}</span>
            <span className="min-w-0 flex-1 truncate text-slate-800">{typed?.title && typed.title !== "New note" ? typed.title : note.title}</span>
            {!agrees && <span className="shrink-0 rounded bg-amber-100 px-1.5 text-[11px] text-amber-900">differs from statement</span>}
            {hasPrevious && <span className="w-32 shrink-0 text-right text-xs tabular-nums text-slate-500" title="Previous year">{money(note.previousTotal)}</span>}
            <span className="w-32 shrink-0 text-right tabular-nums text-slate-900">{money(note.total)}</span>
          </button>
          {isOpen && <div className="border-t px-3 py-2">
            <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">On the statement:{lines.map((l) => <button key={`${l.statement}:${l.code}`} type="button" className="rounded bg-cyan-50 px-2 py-0.5 font-medium text-cyan-800 hover:underline" onClick={() => p.onGoToLine(l.statement, l.code)}>{l.statement === "PL" ? "P&L" : "Balance Sheet"} › {l.label}</button>)}</div>
            <table className="w-full text-xs"><thead><tr className="text-left text-[11px] text-slate-500"><th className="py-1">Ledger</th>{hasPrevious && <th className="w-32 text-right">Previous year</th>}<th className="w-32 text-right">Current</th></tr></thead>
              <tbody>{note.items.map((item) => <tr key={item.id} draggable={!p.readOnly && !!item.statement} onDragStart={() => setDragItem(item)} onDragEnd={() => setDragItem(null)} onContextMenu={(event) => { event.preventDefault(); if (!p.readOnly && item.statement) setMenu({ item, x: event.clientX, y: event.clientY }); }} className="border-t hover:bg-cyan-50"><td className="py-1"><span className="inline-flex items-center gap-1.5"><MoreHorizontal size={12} className="text-slate-400" />{item.code} — {item.name}</span></td>{hasPrevious && <td className="text-right tabular-nums text-slate-500">{money(item.previous)}</td>}<td className="text-right tabular-nums">{money(item.current)}</td></tr>)}</tbody></table>
          </div>}
        </article>;
      })}
    {menu && <div className="fixed z-50 w-64 rounded border bg-white p-1 text-xs shadow-lg" style={{ left: menu.x, top: menu.y }} onMouseLeave={() => setMenu(null)}><button type="button" className="w-full rounded px-2 py-1.5 text-left font-medium text-slate-700 hover:bg-cyan-50" onClick={() => promptMove(menu.item)}>Move ledger to another note…</button><button type="button" className="w-full rounded px-2 py-1.5 text-left font-medium text-slate-700 hover:bg-cyan-50" onClick={() => promptMove(menu.item, true)}>Move and reverse sign…</button><p className="px-2 py-1 text-[10px] text-slate-500">Dragging moves with the normal sign. Reverse sign changes this ledger’s mapped row from debit to credit, or vice versa.</p></div>}
  </section>;
}
