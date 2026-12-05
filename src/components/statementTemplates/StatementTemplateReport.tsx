import { Fragment, useEffect, useState } from "react";
import { Download, Play, RotateCw } from "lucide-react";
import { statementTemplatesApi, type StatementEngineLineResult, type StatementTemplateReport, type StatementTemplateReportQuery } from "../../api";

import { escapeHtml, openPrintWindow } from "../../lib/printWindow";

type Props = { companyId: number; templateId: number; branchId: number; branchName: string; fyCode: string; fyStart: string; fyEnd: string };
const money = (value: string | number | null | undefined) => value == null ? "—" : Number(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const lineVisible = (row: StatementEngineLineResult): boolean => row.visible || row.children.some(lineVisible);
const rowTone = (row: StatementEngineLineResult) => row.role === "MASTER_GROUP" ? "border-t bg-slate-100 font-semibold uppercase tracking-wide text-slate-700" : row.role === "ACCOUNT_GROUP" ? "border-t font-semibold text-slate-700" : row.role === "ACCOUNT_GROUP_TOTAL" ? "border-t-2 bg-slate-50 font-bold" : row.role === "MASTER_GROUP_TOTAL" ? "border-t-2 bg-blue-100 font-bold [border-bottom:3px_double_#94a3b8]" : row.lineType === "HEADING" ? "bg-slate-50 font-semibold text-slate-700" : "border-t text-slate-800";
function StatementRows({ rows, previous, depth = 0 }: { rows: StatementEngineLineResult[]; previous?: Map<string, string | null>; depth?: number }) {
  return <>
    {rows.filter(lineVisible).map((row) => <Fragment key={row.id}>
      <tr className={rowTone(row)}>
        <td className="px-3 py-2" style={{ paddingLeft: `${12 + depth * 20}px` }}>
          {row.code}<span className="ml-2 font-normal">{row.label}</span>
          {row.role && <span className="ml-2 rounded border px-1.5 py-0.5 text-[9px] font-normal uppercase text-slate-500">{row.role.replaceAll("_", " ")}</span>}
        </td>
        <td className="px-3 py-2 text-right tabular-nums">{money(row.amount)}</td>{previous && <td className="px-3 py-2 text-right tabular-nums text-slate-500">{money(previous.get(row.code))}</td>}
      </tr>
      {row.children.length > 0 && <StatementRows rows={row.children} previous={previous} depth={depth + 1} />}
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

  useEffect(() => { setReport(null); setPreviousReport(null); setUnmapped([]); setError(""); }, [templateId, companyId, branchId, fyCode]);

  const query = (): StatementTemplateReportQuery => ({ companyId, templateId, statement, branchId, fiscalYear: fyCode, from, to });
  const previousQuery = (): StatementTemplateReportQuery | null => {
    const start = new Date(`${from}T00:00:00Z`), end = new Date(`${to}T00:00:00Z`);
    if (statement === "BS") {
      const prior = new Date(start); prior.setUTCDate(prior.getUTCDate() - 1);
      const priorTo = prior.toISOString().slice(0, 10);
      return priorTo >= fyStart ? { ...query(), from: fyStart, to: priorTo } : null;
    }
    const days = Math.round((end.getTime() - start.getTime()) / 86400000) + 1;
    const priorEnd = new Date(start); priorEnd.setUTCDate(priorEnd.getUTCDate() - 1);
    const priorStart = new Date(priorEnd); priorStart.setUTCDate(priorStart.getUTCDate() - days + 1);
    const priorFrom = priorStart.toISOString().slice(0, 10), priorTo = priorEnd.toISOString().slice(0, 10);
    return priorFrom >= fyStart ? { ...query(), from: priorFrom, to: priorTo } : null;
  };
  const run = async () => {
    if (!from || !to || from > to || from < fyStart || to > fyEnd) { setError(`Choose dates within ${fyCode} (${fyStart} to ${fyEnd}).`); return; }
    setBusy(true); setError(""); setReport(null); setPreviousReport(null); setUnmapped([]);
    try {
      const prior = compare ? previousQuery() : null;
      const [result, previous] = await Promise.all([statementTemplatesApi.report(query()), prior ? statementTemplatesApi.report(prior) : Promise.resolve(null)]);
      setReport(result); setPreviousReport(previous); setUnmapped(result.unmapped);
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
  const exportPdf = () => {
    if (!report) return;
    const previous = new Map<string, string | null>();
    const collect = (items: StatementEngineLineResult[]) => items.forEach((row) => { previous.set(row.code, row.amount); collect(row.children); });
    if (previousReport) collect(previousReport.rows);
    const rows: string[] = [];
    const walk = (items: StatementEngineLineResult[], depth = 0) => items.filter(lineVisible).forEach((row) => {
      rows.push(`<tr class="${row.role === "MASTER_GROUP" ? "master" : row.role === "ACCOUNT_GROUP" ? "account" : row.role === "ACCOUNT_GROUP_TOTAL" ? "account-total" : row.role === "MASTER_GROUP_TOTAL" ? "master-total" : row.lineType === "HEADING" ? "heading" : ""}"><td style="padding-left:${12 + depth * 22}px">${escapeHtml(row.code)} <span>${escapeHtml(row.label)}</span></td><td>${money(row.amount)}</td>${previousReport ? `<td>${money(previous.get(row.code))}</td>` : ""}</tr>`);
      if (row.children.length) walk(row.children, depth + 1);
    });
    walk(report.rows);
    const popup = openPrintWindow();
    if (!popup) { setError("Allow pop-ups to export the statement as PDF."); return; }
    popup.document.write(`<!doctype html><html><head><title>${escapeHtml(report.template.name)} - ${statement}</title><style>body{font:12px Arial;color:#172033;margin:32px}h1{font-size:18px;text-align:center;margin:0 0 4px}p{color:#64748b;text-align:center;margin:0 0 18px}table{width:100%;border-collapse:collapse}th{background:#334155;color:#fff;text-align:left;padding:8px}th:not(:first-child),td:not(:first-child){text-align:right}td{border-bottom:1px solid #e2e8f0;padding:7px}.heading{font-weight:700;background:#f8fafc}.heading td,.account td,.master td{border-top:1px solid #cbd5e1}.master{font-weight:700;background:#f1f5f9;text-transform:uppercase;letter-spacing:.04em}.account{font-weight:700}.account-total{font-weight:700;background:#f8fafc;border-top:2px solid #94a3b8}.master-total{font-weight:700;background:#dbeafe;border-top:2px solid #64748b;border-bottom:3px double #94a3b8}</style></head><body><h1>${escapeHtml(report.template.name)} — ${statement === "PL" ? "Profit & Loss" : "Balance Sheet"}</h1><p>${report.periodMode === "AS_OF_END" ? `As at ${report.to}` : `For ${report.from} to ${report.to}`} · FY ${report.fiscalYear}${previousReport ? " · comparative included" : ""}</p><table><thead><tr><th>Particulars</th><th>Current</th>${previousReport ? "<th>Comparative</th>" : ""}</tr></thead><tbody>${rows.join("")}</tbody></table><script>window.onload=()=>window.print();</script></body></html>`);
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
        const walk = (items: StatementEngineLineResult[], depth = 0) => items.filter(lineVisible).forEach((row) => { const tone = row.role === "MASTER_GROUP" ? "master" : row.role === "ACCOUNT_GROUP" ? "account" : row.role === "ACCOUNT_GROUP_TOTAL" ? "account-total" : row.role === "MASTER_GROUP_TOTAL" ? "master-total" : row.lineType === "HEADING" ? "heading" : ""; rows.push(`<tr class="${tone}"><td style="padding-left:${12 + depth * 22}px">${escapeHtml(row.code)} ${escapeHtml(row.label)}</td><td>${money(row.amount)}</td></tr>`); if (row.children.length) walk(row.children, depth + 1); });
        walk(source.rows);
        return `<h2>${title}</h2><table><thead><tr><th>Particulars</th><th>Amount</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
      };
      popup.document.write(`<!doctype html><html><head><title>${escapeHtml(report.template.name)} statements</title><style>body{font:12px Arial;color:#172033;margin:28px}h1{text-align:center;font-size:18px}h2{margin-top:28px;border-bottom:2px solid #334155;padding-bottom:4px}table{width:100%;border-collapse:collapse}th{background:#334155;color:#fff;text-align:left;padding:7px}th:last-child,td:last-child{text-align:right}td{border-bottom:1px solid #e2e8f0;padding:6px}.heading{font-weight:700;background:#f8fafc}.master{font-weight:700;background:#f1f5f9;text-transform:uppercase;letter-spacing:.04em;border-top:1px solid #cbd5e1}.account{font-weight:700;border-top:1px solid #cbd5e1}.account-total{font-weight:700;background:#f8fafc;border-top:2px solid #94a3b8}.master-total{font-weight:700;background:#dbeafe;border-top:2px solid #64748b;border-bottom:3px double #94a3b8}</style></head><body><h1>${escapeHtml(report.template.name)} · Financial Statements</h1><p style="text-align:center">${report.from} to ${report.to} · FY ${report.fiscalYear}</p>${section(statement === "PL" ? "Profit & Loss" : "Balance Sheet", report)}${section(other === "PL" ? "Profit & Loss" : "Balance Sheet", second)}<script>window.onload=()=>window.print();</script></body></html>`); popup.document.close();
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
        <label className="flex items-center gap-1 text-xs text-slate-600"><input type="checkbox" checked={compare} onChange={(e) => { setCompare(e.target.checked); setPreviousReport(null); }} />Compare prior period</label>
        <button type="button" className="btn btn-primary" disabled={busy || !templateId} onClick={() => void run()}><Play size={14} />{busy ? "Running…" : "Run"}</button>
        {report && <button type="button" className="btn" disabled={unmappedBusy} onClick={() => void refreshUnmapped()}><RotateCw size={14} />{unmappedBusy ? "Loading…" : "Unmapped"}</button>}
        {report && <button type="button" className="btn" onClick={exportCsv}><Download size={14} />CSV</button>}
        {report && <button type="button" className="btn" onClick={exportPdf}><Download size={14} />PDF</button>}
        {report && <button type="button" className="btn" onClick={() => void exportBundlePdf()}><Download size={14} />Bundle PDF</button>}
      </div>
      {error && <div role="alert" className="mt-2 rounded border border-rose-200 bg-rose-50 px-3 py-1.5 text-sm text-rose-700">{error}</div>}
    </section>

    {report && <div className={`grid items-start gap-2 ${side ? "xl:grid-cols-[minmax(0,1fr)_minmax(220px,22%)]" : ""}`}>
      <section className="min-w-0 overflow-hidden rounded border bg-white shadow-sm" aria-label="Statement">
        <div className="border-b px-4 py-2 text-center"><div className="text-[10px] font-semibold uppercase tracking-wide text-blue-700">{report.template.name}</div><h2 className="font-semibold text-slate-900">{statement === "PL" ? "Profit & Loss" : "Balance Sheet"}</h2><p className="text-xs text-slate-500">{report.periodMode === "AS_OF_END" ? `As at ${report.to}` : `For ${report.from} to ${report.to}`} · FY {report.fiscalYear}</p></div>
        <div className="overflow-auto"><table className="w-full min-w-[420px] text-xs"><thead><tr className="bg-slate-700 text-left text-white"><th className="px-3 py-2">Particulars</th><th className="px-3 py-2 text-right">Current (NPR)</th>{previousReport && <th className="px-3 py-2 text-right">Comparative (NPR)</th>}</tr></thead><tbody><StatementRows rows={report.rows} previous={previousReport ? new Map((() => { const map = new Map<string, string | null>(); const walk = (items: StatementEngineLineResult[]) => items.forEach((row) => { map.set(row.code, row.amount); walk(row.children); }); walk(previousReport.rows); return map; })()) : undefined} /></tbody></table></div>
        {!report.rows.length && <div className="p-8 text-center text-sm text-slate-500">This template has no lines for the selected statement.</div>}
      </section>
      <aside className="min-w-0 space-y-2" aria-label="Checks">
        {report.warnings.length > 0 && <section className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-amber-950"><h3 className="text-xs font-semibold">Report warnings</h3><ul className="mt-1 list-disc space-y-1 pl-4 text-[11px]">{report.warnings.map((warning, index) => <li key={`${index}:${warning}`}>{warning}</li>)}</ul></section>}
        {report.stockOpeningMismatches?.length ? <section className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-amber-950"><h3 className="text-xs font-semibold">Stock-opening mismatches</h3><ul className="mt-1 list-disc pl-4 text-[11px]">{report.stockOpeningMismatches.map((row, index) => <li key={`${index}:${row.ledger}`}>{row.ledger}: stock opening {row.stock} vs ledger opening {row.ledgerBalance}</li>)}</ul></section> : null}
        <section className="overflow-hidden rounded border bg-white">
          <div className="flex items-center justify-between gap-2 border-b px-3 py-2"><div><h3 className="text-xs font-semibold text-slate-800">Unmapped ledgers</h3><p className="text-[11px] text-slate-500">Non-zero balances no line claims.</p></div><span className="rounded bg-slate-100 px-2 py-0.5 text-xs tabular-nums">{unmapped.length}</span></div>
          {unmapped.length ? <div className="max-h-[calc(100vh-18rem)] overflow-auto"><table className="w-full text-[11px]"><tbody>{unmapped.map((row) => <tr key={row.id} className="border-t"><td className="px-2 py-1.5">{row.code} — {row.name}<div className="text-[10px] text-slate-500">{row.accountType}</div></td><td className="px-2 py-1.5 text-right tabular-nums">{money(row.amount)}</td></tr>)}</tbody></table></div> : <p className="p-3 text-center text-[11px] text-emerald-700">No non-zero unmapped balances.</p>}
        </section>
      </aside>
    </div>}
    {!report && !busy && !error && <div className="rounded border border-dashed bg-white p-10 text-center text-sm text-slate-500">Choose a statement and date range, then run the report to preview its lines and unmapped ledgers.</div>}
  </div>;
}
