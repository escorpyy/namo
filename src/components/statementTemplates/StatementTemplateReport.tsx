import { Fragment, useEffect, useRef, useState } from "react";
import { Download, Maximize2, Play, RotateCw } from "lucide-react";
import { cashFlowClassesApi, financialReportsApi, masterApi, statementTemplatesApi, type StatementEngineLineResult, type StatementTemplateReport, type StatementTemplateReportQuery } from "../../api";

import { previousYearPeriod, showComparativeRows } from "../../lib/comparativePeriod";
import { escapeHtml, openPrintWindow } from "../../lib/printWindow";
import { buildCashFlow, classResolver } from "../../lib/cashFlow";
import { buildNotes, finalisationChecks, noteAnchor, notesHtml, type CheckItem } from "../../lib/statementNotes";
import { statementWorkbook } from "../../lib/statementExcel";
import StatementLineLedgers, { type DrillContext } from "./StatementLineLedgers";

type Props = { companyId: number; templateId: number; branchId: number | "all"; branchName: string; fyCode: string; fyStart: string; fyEnd: string };
const money = (value: string | number | null | undefined) => value == null ? "—" : Number(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const lineVisible = (row: StatementEngineLineResult): boolean => row.visible || row.children.some(lineVisible);
const openNote = (reference: string) => { const el = document.getElementById(noteAnchor(reference)); if (el instanceof HTMLDetailsElement) { el.open = true; el.scrollIntoView({ block: "center" }); } };
const noteLink = (reference: string | null) => (reference ? `<a href="#${noteAnchor(reference)}">${escapeHtml(reference)}</a>` : "");
const rowTone = (row: StatementEngineLineResult) => row.role === "MASTER_GROUP" ? "border-t bg-slate-100 font-semibold uppercase tracking-wide text-slate-700" : row.role === "ACCOUNT_GROUP" ? "border-t font-semibold text-slate-700" : row.role === "ACCOUNT_GROUP_TOTAL" ? "border-t-2 bg-slate-50 font-bold" : row.role === "MASTER_GROUP_TOTAL" ? "border-t-2 bg-blue-100 font-bold [border-bottom:3px_double_#94a3b8]" : row.lineType === "HEADING" ? "bg-slate-50 font-semibold text-slate-700" : "border-t text-slate-800";
type ReportFormat = { border: "rows" | "grid" | "none"; particularsAlign: "left" | "center" | "right" };
const cellBorder = (border: ReportFormat["border"]) => border === "grid" ? "border border-slate-200" : border === "rows" ? "border-b border-slate-100" : "border-0";
function StatementRows({ rows, previous, depth = 0, drill, format }: { rows: StatementEngineLineResult[]; previous?: Map<string, string | null>; depth?: number; drill: DrillContext; format: ReportFormat }) {
  const [open, setOpen] = useState<Record<number, boolean>>({});
  return <>
    {rows.filter(lineVisible).map((row) => <Fragment key={row.id}>
      <tr className={rowTone(row)}>
        <td className={`${cellBorder(format.border)} px-3 py-2`} style={{ paddingLeft: `${12 + depth * 20}px`, textAlign: format.particularsAlign }}>
          {row.label}<span className="ml-2 text-[10px] font-normal text-slate-500">{row.code}</span>
          {row.noteNo && <button type="button" className="ml-2 text-[11px] font-normal text-cyan-800 underline" onClick={() => openNote(row.noteNo!)}>Note {row.noteNo}</button>}
          {row.role && <span className="ml-2 rounded border px-1.5 py-0.5 text-[9px] font-normal uppercase text-slate-500">{row.role.replaceAll("_", " ")}</span>}
        </td>
        <td className={`${cellBorder(format.border)} px-3 py-2 text-right tabular-nums`}>{row.ledgers.length ? <button type="button" className="underline decoration-dotted" title="Show the ledgers behind this figure" aria-expanded={!!open[row.id]} onClick={() => setOpen((now) => ({ ...now, [row.id]: !now[row.id] }))}>{money(row.amount)}</button> : money(row.amount)}</td>{previous && <td className={`${cellBorder(format.border)} px-3 py-2 text-right tabular-nums text-slate-500`}>{money(previous.get(row.code))}</td>}
      </tr>
      {open[row.id] && <StatementLineLedgers row={row} drill={drill} columns={previous ? 3 : 2} indent={12 + depth * 20} />}
      {row.children.length > 0 && <StatementRows rows={row.children} previous={previous} depth={depth + 1} drill={drill} format={format} />}
    </Fragment>)}
  </>;
}

export function StatementTemplateReport({ companyId, templateId, branchId, branchName, fyCode, fyStart, fyEnd }: Props) {
  const [statement, setStatement] = useState<"PL" | "BS">("PL");
  const [from, setFrom] = useState(fyStart);
  const [to, setTo] = useState(fyEnd);
  const [report, setReport] = useState<StatementTemplateReport | null>(null);
  const [previousReport, setPreviousReport] = useState<StatementTemplateReport | null>(null);
  const [compare, setCompare] = useState(false);
  const [unmapped, setUnmapped] = useState<StatementTemplateReport["unmapped"]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [unmappedBusy, setUnmappedBusy] = useState(false);
  const [checklist, setChecklist] = useState<CheckItem[]>([]);
  const [format, setFormat] = useState<ReportFormat>({ border: "rows", particularsAlign: "left" });
  const [widths, setWidths] = useState({ particulars: 64, current: 18, comparative: 18 });
  const tableRef = useRef<HTMLTableElement>(null);
  const resizeRef = useRef<{ key: "particulars" | "current" | "comparative"; x: number; value: number } | null>(null);
  const notes = report ? buildNotes(report.rows, previousReport?.rows, { onlySubgroups: true }) : [];

  useEffect(() => {
    const move = (event: PointerEvent) => {
      const drag = resizeRef.current, width = tableRef.current?.clientWidth;
      if (!drag || !width) return;
      const delta = (event.clientX - drag.x) / width * 100;
      const next = Math.max(10, Math.min(80, drag.value + delta));
      setWidths((old) => {
        const other = 100 - next;
        if (drag.key === "particulars") return { particulars: next, current: previousReport ? other * old.current / (old.current + old.comparative) : other, comparative: previousReport ? other * old.comparative / (old.current + old.comparative) : 0 };
        const particulars = Math.max(25, Math.min(80, old.particulars));
        const numeric = 100 - particulars;
        if (!previousReport) return { particulars, current: numeric, comparative: 0 };
        const current = drag.key === "current" ? Math.max(10, Math.min(numeric - 10, next)) : old.current;
        const comparative = drag.key === "comparative" ? Math.max(10, Math.min(numeric - 10, next)) : old.comparative;
        return drag.key === "current" ? { particulars, current, comparative: numeric - current } : { particulars, current: numeric - comparative, comparative };
      });
    };
    const stop = () => { resizeRef.current = null; document.body.style.cursor = ""; };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", stop);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", stop); };
  }, [previousReport]);
  const startResize = (key: "particulars" | "current" | "comparative", event: React.PointerEvent) => {
    event.preventDefault(); event.stopPropagation();
    resizeRef.current = { key, x: event.clientX, value: widths[key] }; document.body.style.cursor = "col-resize";
  };
  const autofit = () => {
    if (!report) return;
    let longest = 12;
    const walk = (rows: StatementEngineLineResult[], depth = 0) => rows.forEach((row) => { longest = Math.max(longest, row.code.length + row.label.length + depth * 2 + 4); walk(row.children, depth + 1); });
    walk(report.rows);
    const particulars = Math.max(45, Math.min(78, longest * 1.7));
    const numeric = 100 - particulars;
    setWidths({ particulars, current: previousReport ? numeric / 2 : numeric, comparative: previousReport ? numeric / 2 : 0 });
  };

  // Worked out after each run. A part that cannot be fetched shows as "could not be checked", never as passed.
  useEffect(() => {
    setChecklist([]);
    if (!report) return;
    let live = true;
    const q = { companyId, branchId, fiscalYear: report.fiscalYear, from: report.from, to: report.to };
    const cash = Promise.all([financialReportsApi.get("balance-sheet", q), financialReportsApi.get("profit-loss", q), cashFlowClassesApi.get(companyId)])
      .then(([bs, pl, classes]) => buildCashFlow(bs.rows, pl.rows, Number(bs.totals.currentResult), Number(pl.totals.currentResult), classResolver(classes)).difference)
      .catch(() => null);
    const typed = statementTemplatesApi.get(companyId, templateId).then((t) => t.notes ?? []).catch(() => []);
    void Promise.all([cash, typed]).then(([cashDifference, typedNotes]) => {
      if (live) setChecklist(finalisationChecks({ statement: report.statement, unmapped: report.unmapped.length, balance: (report.checks as { ok: boolean; message: string }[] | undefined)?.[0], notes: buildNotes(report.rows, [], { onlySubgroups: true }), typed: typedNotes, cashDifference }));
    });
    return () => { live = false; };
  }, [report]);

  useEffect(() => { setReport(null); setPreviousReport(null); setUnmapped([]); setError(""); }, [templateId, companyId, branchId, fyCode]);

  const query = (): StatementTemplateReportQuery => ({ companyId, templateId, statement, branchId, fiscalYear: fyCode, from, to });
  const previousQuery = async (): Promise<StatementTemplateReportQuery | null> => {
    const years = await masterApi("fiscal-years").list(companyId);
    const period = previousYearPeriod(years.map((y) => ({ code: String(y.code), startDate: String(y.startDate), endDate: String(y.endDate) })), fyStart, fyEnd, from, to);
    return period ? { ...query(), ...period } : null;
  };
  const run = async () => {
    if (!from || !to || from > to || from < fyStart || to > fyEnd) { setError(`Choose dates within ${fyCode} (${fyStart} to ${fyEnd}).`); return; }
    setBusy(true); setError(""); setReport(null); setPreviousReport(null); setUnmapped([]);
    try {
      const prior = compare ? await previousQuery() : null;
      const [result, previous] = await Promise.all([statementTemplatesApi.report(query()), prior ? statementTemplatesApi.report(prior) : Promise.resolve(null)]);
      setReport(previous ? { ...result, rows: showComparativeRows(result.rows, previous.rows) } : result); setPreviousReport(previous); setUnmapped(result.unmapped);
      if (compare && !previous) setError("No fiscal year directly before this one, so there is nothing to compare with.");
    } catch (e) { setError((e as Error).message || "Could not run the statement."); }
    finally { setBusy(false); }
  };
  const refreshUnmapped = async () => {
    setUnmappedBusy(true); setError("");
    try { const result = await statementTemplatesApi.unmapped(query()); setUnmapped(result.unmapped); }
    catch (e) { setError((e as Error).message || "Could not load unmapped ledgers."); }
    finally { setUnmappedBusy(false); }
  };
  const exportCsv = () => {
    if (!report) return;
    const previous = new Map<string, string | null>();
    const collect = (items: StatementEngineLineResult[]) => items.forEach((row) => { previous.set(row.code, row.amount); collect(row.children); });
    if (previousReport) collect(previousReport.rows);
    const rows: string[][] = [["Code", "Statement line", "Current amount", ...(previousReport ? ["Comparative amount"] : [])]];
    const walk = (items: StatementEngineLineResult[]) => items.forEach((row) => { if (row.visible) rows.push([row.code, row.label, row.amount ?? "", ...(previousReport ? [previous.get(row.code) ?? ""] : [])]); walk(row.children); });
    walk(report.rows);
    if (unmapped.length) { rows.push(["", "Unmapped ledgers", "", ...(previousReport ? [""] : [])]); unmapped.forEach((row) => rows.push([row.code, row.name, row.amount, ...(previousReport ? [""] : [])])); }
    const content = rows.map((row) => row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(",")).join("\n");
    const link = document.createElement("a"); link.href = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
    link.download = `${statement.toLowerCase()}-${fyCode}-${to}.csv`; link.click(); URL.revokeObjectURL(link.href);
  };
  const exportExcel = () => {
    if (!report) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([statementWorkbook(report, previousReport, notes, checklist) as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    link.download = `${statement.toLowerCase()}-${report.fiscalYear.replace(/[^0-9a-z-]+/gi, "-")}-${to}.xlsx`; link.click(); URL.revokeObjectURL(link.href);
  };
  const exportPdf = () => {
    if (!report) return;
    const previous = new Map<string, string | null>();
    const collect = (items: StatementEngineLineResult[]) => items.forEach((row) => { previous.set(row.code, row.amount); collect(row.children); });
    if (previousReport) collect(previousReport.rows);
    const rows: string[] = [];
    const walk = (items: StatementEngineLineResult[], depth = 0) => items.filter(lineVisible).forEach((row) => {
      rows.push(`<tr class="${row.role === "MASTER_GROUP" ? "master" : row.role === "ACCOUNT_GROUP" ? "account" : row.role === "ACCOUNT_GROUP_TOTAL" ? "account-total" : row.role === "MASTER_GROUP_TOTAL" ? "master-total" : row.lineType === "HEADING" ? "heading" : ""}"><td style="padding-left:${12 + depth * 22}px">${escapeHtml(row.label)} <span style="color:#64748b;font-size:10px">${escapeHtml(row.code)}</span></td><td>${noteLink(row.noteNo)}</td><td>${money(row.amount)}</td>${previousReport ? `<td>${money(previous.get(row.code))}</td>` : ""}</tr>`);
      if (row.children.length) walk(row.children, depth + 1);
    });
    walk(report.rows);
    const popup = openPrintWindow();
    if (!popup) { setError("Allow pop-ups to export the statement as PDF."); return; }
    popup.document.write(`<!doctype html><html><head><title>${escapeHtml(report.template.name)} - ${statement}</title><style>body{font:12px Arial;color:#172033;margin:32px}h1{font-size:18px;text-align:center;margin:0 0 4px}p{color:#64748b;text-align:center;margin:0 0 18px}table{width:100%;border-collapse:collapse}th{background:#334155;color:#fff;text-align:left;padding:8px}th:not(:first-child),td:not(:first-child){text-align:right}td{border-bottom:1px solid #e2e8f0;padding:7px}.heading{font-weight:700;background:#f8fafc}.heading td,.account td,.master td{border-top:1px solid #cbd5e1}.master{font-weight:700;background:#f1f5f9;text-transform:uppercase;letter-spacing:.04em}.account{font-weight:700}.account-total{font-weight:700;background:#f8fafc;border-top:2px solid #94a3b8}.master-total{font-weight:700;background:#dbeafe;border-top:2px solid #64748b;border-bottom:3px double #94a3b8}</style></head><body><h1>${escapeHtml(report.template.name)} — ${statement === "PL" ? "Profit & Loss" : "Balance Sheet"}</h1><p>${report.periodMode === "AS_OF_END" ? `As at ${report.to}` : `For ${report.from} to ${report.to}`} · FY ${report.fiscalYear}${previousReport ? " · comparative included" : ""}</p><table><thead><tr><th>Particulars</th><th>Note</th><th>Current</th>${previousReport ? "<th>Comparative</th>" : ""}</tr></thead><tbody>${rows.join("")}</tbody></table>${notesHtml(notes, !!previousReport)}<script>window.onload=()=>window.print();</script></body></html>`);
    popup.document.close();
  };

  const exportBundlePdf = async () => {
    if (!report) return;
    // Open during the click: browsers may block a window opened after waiting for the server.
    const popup = openPrintWindow();
    if (!popup) { setError("Allow pop-ups to export the statement bundle as PDF."); return; }
    setBusy(true); setError("");
    try {
      const other = statement === "PL" ? "BS" : "PL";
      const second = await statementTemplatesApi.report({ ...query(), statement: other });
      const section = (title: string, source: StatementTemplateReport) => {
        const rows: string[] = [];
        const walk = (items: StatementEngineLineResult[], depth = 0) => items.filter(lineVisible).forEach((row) => { const tone = row.role === "MASTER_GROUP" ? "master" : row.role === "ACCOUNT_GROUP" ? "account" : row.role === "ACCOUNT_GROUP_TOTAL" ? "account-total" : row.role === "MASTER_GROUP_TOTAL" ? "master-total" : row.lineType === "HEADING" ? "heading" : ""; rows.push(`<tr class="${tone}"><td style="padding-left:${12 + depth * 22}px">${escapeHtml(row.label)} <span style="color:#64748b;font-size:10px">${escapeHtml(row.code)}</span></td><td>${noteLink(row.noteNo)}</td><td>${money(row.amount)}</td></tr>`); if (row.children.length) walk(row.children, depth + 1); });
        walk(source.rows);
        return `<h2>${title}</h2><table><thead><tr><th>Particulars</th><th>Note</th><th>Amount</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
      };
      popup.document.write(`<!doctype html><html><head><title>${escapeHtml(report.template.name)} statements</title><style>body{font:12px Arial;color:#172033;margin:28px}h1{text-align:center;font-size:18px}h2{margin-top:28px;border-bottom:2px solid #334155;padding-bottom:4px}table{width:100%;border-collapse:collapse}th{background:#334155;color:#fff;text-align:left;padding:7px}th:last-child,td:last-child{text-align:right}td{border-bottom:1px solid #e2e8f0;padding:6px}.heading{font-weight:700;background:#f8fafc}.master{font-weight:700;background:#f1f5f9;text-transform:uppercase;letter-spacing:.04em;border-top:1px solid #cbd5e1}.account{font-weight:700;border-top:1px solid #cbd5e1}.account-total{font-weight:700;background:#f8fafc;border-top:2px solid #94a3b8}.master-total{font-weight:700;background:#dbeafe;border-top:2px solid #64748b;border-bottom:3px double #94a3b8}</style></head><body><h1>${escapeHtml(report.template.name)} · Financial Statements</h1><p style="text-align:center">${report.from} to ${report.to} · FY ${report.fiscalYear}</p>${section(statement === "PL" ? "Profit & Loss" : "Balance Sheet", report)}${section(other === "PL" ? "Profit & Loss" : "Balance Sheet", second)}${notesHtml(buildNotes([...report.rows, ...second.rows], [], { onlySubgroups: true }), false)}<script>window.onload=()=>window.print();</script></body></html>`); popup.document.close();
    } catch (e) { popup.close(); setError((e as Error).message || "Could not export the statement bundle."); }
    finally { setBusy(false); }
  };

  const side = !!report;
  // Layout: one compact control row, then the statement (about 78%) beside a narrow checks panel (about 22%).
  return <div className="flex min-h-0 flex-col gap-2">
    <section className="rounded border bg-white px-2 py-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Statement" className="fld h-8 w-44" disabled={busy || unmappedBusy} value={statement} onChange={(e) => { setStatement(e.target.value as "PL" | "BS"); setReport(null); setPreviousReport(null); setUnmapped([]); setError(""); }}><option value="PL">Profit &amp; Loss</option><option value="BS">Balance Sheet</option></select>
        <label className="flex items-center gap-1 text-xs text-slate-600">From<input className="fld h-8 w-36" type="date" disabled={busy || unmappedBusy} min={fyStart} max={fyEnd} value={from} onChange={(e) => { setFrom(e.target.value); setReport(null); setUnmapped([]); setError(""); }} /></label>
        <label className="flex items-center gap-1 text-xs text-slate-600">To<input className="fld h-8 w-36" type="date" disabled={busy || unmappedBusy} min={fyStart} max={fyEnd} value={to} onChange={(e) => { setTo(e.target.value); setReport(null); setUnmapped([]); setError(""); }} /></label>
        <span className="mr-auto text-[11px] text-slate-500">{branchName} · FY {fyCode}{statement === "BS" ? " · balance as at end date" : " · selected-period movement"}</span>
        <label className="flex items-center gap-1 text-xs text-slate-600"><input type="checkbox" checked={compare} onChange={(e) => { setCompare(e.target.checked); setReport(null); setPreviousReport(null); }} />Compare previous year</label>
        <button type="button" className="btn btn-primary" disabled={busy || !templateId} onClick={() => void run()}><Play size={14} />{busy ? "Running…" : "Run"}</button>
        {report && <button type="button" className="btn" disabled={unmappedBusy} onClick={() => void refreshUnmapped()}><RotateCw size={14} />{unmappedBusy ? "Loading…" : "Unmapped"}</button>}
        {report && <button type="button" className="btn" disabled={!checklist.length} onClick={exportExcel}><Download size={14} />Excel</button>}
        {report && <button type="button" className="btn" onClick={exportCsv}><Download size={14} />CSV</button>}
        {report && <button type="button" className="btn" onClick={exportPdf}><Download size={14} />PDF</button>}
        {report && <button type="button" className="btn" onClick={() => void exportBundlePdf()}><Download size={14} />Bundle PDF</button>}
        {report && <><label className="flex items-center gap-1 text-[11px] text-slate-600">Borders<select className="fld h-8" value={format.border} onChange={(e) => setFormat((old) => ({ ...old, border: e.target.value as ReportFormat["border"] }))}><option value="rows">Rows</option><option value="grid">Grid</option><option value="none">None</option></select></label><label className="flex items-center gap-1 text-[11px] text-slate-600">Particulars<select className="fld h-8" value={format.particularsAlign} onChange={(e) => setFormat((old) => ({ ...old, particularsAlign: e.target.value as ReportFormat["particularsAlign"] }))}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></label><button type="button" className="btn" onClick={autofit} title="Fit columns to the statement contents"><Maximize2 size={14} />Autofit</button></>}
      </div>
      {error && <div role="alert" className="mt-2 rounded border border-rose-200 bg-rose-50 px-3 py-1.5 text-sm text-rose-700">{error}</div>}
    </section>

    {report && <div className={`grid items-start gap-2 ${side ? "xl:grid-cols-[minmax(0,1fr)_minmax(220px,22%)]" : ""}`}>
      <section className="min-w-0 overflow-hidden rounded border bg-white shadow-sm" aria-label="Statement">
        <div className="border-b px-4 py-2 text-center"><div className="text-[10px] font-semibold uppercase tracking-wide text-blue-700">{report.template.name}</div><h2 className="font-semibold text-slate-900">{statement === "PL" ? "Profit & Loss" : "Balance Sheet"}</h2><p className="text-xs text-slate-500">{report.periodMode === "AS_OF_END" ? `As at ${report.to}` : `For ${report.from} to ${report.to}`} · FY {report.fiscalYear}</p></div>
        <div className="overflow-auto"><table ref={tableRef} className="rpt w-full min-w-[420px] text-xs" style={{ tableLayout: "fixed" }}><colgroup><col style={{ width: `${widths.particulars}%` }} /><col style={{ width: `${previousReport ? widths.current : 100 - widths.particulars}%` }} />{previousReport && <col style={{ width: `${widths.comparative}%` }} />}</colgroup><thead><tr className="bg-slate-700 text-left text-white"><th className="relative px-3 py-2" style={{ textAlign: format.particularsAlign }}>Particulars<span role="separator" aria-label="Resize particulars column" tabIndex={0} className="absolute inset-y-0 right-0 w-2 cursor-col-resize touch-none hover:bg-white/30" onPointerDown={(e) => startResize("particulars", e)} /></th><th className="relative px-3 py-2 text-right">Current (NPR)<span role="separator" aria-label="Resize current column" tabIndex={0} className="absolute inset-y-0 right-0 w-2 cursor-col-resize touch-none hover:bg-white/30" onPointerDown={(e) => startResize("current", e)} /></th>{previousReport && <th className="relative px-3 py-2 text-right">Comparative (NPR)<span role="separator" aria-label="Resize comparative column" tabIndex={0} className="absolute inset-y-0 right-0 w-2 cursor-col-resize touch-none hover:bg-white/30" onPointerDown={(e) => startResize("comparative", e)} /></th>}</tr></thead><tbody><StatementRows rows={report.rows} previous={previousReport ? new Map((() => { const map = new Map<string, string | null>(); const walk = (items: StatementEngineLineResult[]) => items.forEach((row) => { map.set(row.code, row.amount); walk(row.children); }); walk(previousReport.rows); return map; })()) : undefined} drill={{ companyId, branchId, fiscalYear: report.fiscalYear, from: report.periodMode === "AS_OF_END" ? fyStart.slice(0, 10) : report.from, to: report.to }} format={format} /></tbody></table></div>
        {!report.rows.length && <div className="p-8 text-center text-sm text-slate-500">This template has no lines for the selected statement.</div>}
        {notes.length > 0 && <div className="border-t px-3 py-2"><h3 className="text-xs font-semibold text-slate-800">Notes (from the ledgers)</h3>
          {notes.map((note) => <details key={note.reference} id={noteAnchor(note.reference)} className="border-t py-1 text-xs"><summary className="cursor-pointer">Note {note.reference}: {note.title} — <span className="tabular-nums">{money(note.total)}</span>{previousReport && <span className="ml-2 tabular-nums text-slate-500">({money(note.previousTotal)})</span>}</summary>
            <table className="rpt w-full"><tbody>{note.items.map((item) => <tr key={item.id} className="border-t"><td className="py-0.5 pl-4">{item.name}<span className="ml-2 text-[10px] text-slate-500">{item.code}</span></td><td className="text-right tabular-nums">{money(item.current)}</td>{previousReport && <td className="text-right tabular-nums text-slate-500">{money(item.previous)}</td>}</tr>)}</tbody></table>
          </details>)}
        </div>}
      </section>
      <aside className="min-w-0 space-y-2" aria-label="Checks">
        <section className="rounded border bg-white px-3 py-2"><h3 className="text-xs font-semibold text-slate-800">Before you finalise</h3>
          {!checklist.length ? <p className="text-[11px] text-slate-500">Checking…</p> : <ul className="mt-1 space-y-1 text-[11px]">{checklist.map((c) => <li key={c.label} className={c.ok ? "text-emerald-700" : "text-amber-800"}><strong>{c.ok ? "OK" : "Check"}: {c.label}</strong><div className="text-slate-600">{c.detail}</div></li>)}</ul>}
        </section>
        {report.warnings.length > 0 && <section className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-amber-950"><h3 className="text-xs font-semibold">Report warnings</h3><ul className="mt-1 list-disc space-y-1 pl-4 text-[11px]">{report.warnings.map((warning, index) => <li key={`${index}:${warning}`}>{warning}</li>)}</ul></section>}
        {report.stockOpeningMismatches?.length ? <section className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-amber-950"><h3 className="text-xs font-semibold">Stock-opening mismatches</h3><ul className="mt-1 list-disc pl-4 text-[11px]">{report.stockOpeningMismatches.map((row, index) => <li key={`${index}:${row.ledger}`}>{row.ledger}: stock opening {row.stock} vs ledger opening {row.ledgerBalance}</li>)}</ul></section> : null}
        <section className="overflow-hidden rounded border bg-white">
          <div className="flex items-center justify-between gap-2 border-b px-3 py-2"><div><h3 className="text-xs font-semibold text-slate-800">Unmapped ledgers</h3><p className="text-[11px] text-slate-500">Non-zero balances no line claims.</p></div><span className="rounded bg-slate-100 px-2 py-0.5 text-xs tabular-nums">{unmapped.length}</span></div>
          {unmapped.length ? <div className="max-h-[calc(100vh-18rem)] overflow-auto"><table className="rpt w-full text-[11px]"><tbody>{unmapped.map((row) => <tr key={row.id} className="border-t"><td className="px-2 py-1.5">{row.name}<span className="ml-2 text-[10px] text-slate-500">{row.code}</span><div className="text-[10px] text-slate-500">{row.accountType}</div></td><td className="px-2 py-1.5 text-right tabular-nums">{money(row.amount)}</td></tr>)}</tbody></table></div> : <p className="p-3 text-center text-[11px] text-emerald-700">No non-zero unmapped balances.</p>}
        </section>
      </aside>
    </div>}
    {!report && !busy && !error && <div className="rounded border border-dashed bg-white p-10 text-center text-sm text-slate-500">Choose a statement and date range, then run the report to preview its lines and unmapped ledgers.</div>}
  </div>;
}
