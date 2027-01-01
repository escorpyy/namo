import type { BranchChoice } from "../../types";
import { useCallback, useEffect, useMemo, useState, type MutableRefObject } from "react";
import { Download } from "lucide-react";
import { journalApi, type JRegisterResult } from "../../api";
import { DocHeader, groupIN } from "../../components/purchase/Bits";
import { ReportFilters, emptyReportFilters, type ReportFilterValues, type ReportMasterFilter } from "../../components/reports/ReportFilters";
import { adToBs } from "../../lib/nepaliDate";
import type { StatusInfo } from "../../types";
import { useScreenRefresh } from "../../shell/useScreenRefresh";

const PAGE_SIZE = 100;
const STATES: Record<string, string> = { DRAFT: "Draft", POSTED: "Posted", REVERSED: "Reversed", REVERSAL: "Reversal" };
const money = (value: string | number | undefined) => groupIN(Number(value || 0).toFixed(2));
const date = (value: string | null | undefined, calendar: "BS" | "AD") => !value ? "—" : calendar === "BS" ? adToBs(value) ?? value : value;
const opts = (rows: { id: number; code: string; name: string }[]) => rows.map((r) => ({ value: r.id, label: r.name }));
const csvCell = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;

function exportPage(data: JRegisterResult) {
  const header = ["Voucher date (AD)", "Voucher number", "Remarks", "Status", "Lines", "Debit", "Credit"];
  const body = data.rows.map((r) => [r.voucherDate, r.voucherNumber, r.remarks, STATES[r.state] ?? r.state, r.lineCount, r.debitAmount, r.creditAmount].map(csvCell).join(","));
  const blob = new Blob(["\uFEFF" + [header.map(csvCell).join(","), ...body].join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url; a.download = "journal-voucher-register.csv"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function JournalRegisterScreen(p: {
  companyId: number; branchId: BranchChoice; branchName: string; fyCode: string; fyStart: string; fyEnd: string; calendar: "BS" | "AD";
  setStatus: (s: StatusInfo) => void; dirtyRef: MutableRefObject<boolean>; onOpenSource: (screen: string, id: number) => void;
}) {
  const [lookups, setLookups] = useState<Awaited<ReturnType<typeof journalApi.lookups>> | null>(null);
  const [lookupError, setLookupError] = useState("");
  const defaults = useMemo(() => emptyReportFilters(p.fyStart, p.fyEnd), [p.fyStart, p.fyEnd]);
  const [filters, setFilters] = useState<ReportFilterValues>(defaults), [applied, setApplied] = useState<ReportFilterValues>(defaults);
  const [search, setSearch] = useState(""), [appliedSearch, setAppliedSearch] = useState("");
  const [page, setPage] = useState(0), [data, setData] = useState<JRegisterResult | null>(null);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    journalApi.lookups(p.companyId).then((r) => { if (live) setLookups(r); }).catch((e: Error) => { if (live) setLookupError(e.message || "Could not load journal masters."); });
    return () => { live = false; };
  }, [p.companyId]);
  useEffect(() => { p.dirtyRef.current = false; }, [p.dirtyRef]);

  const masters = useMemo<ReportMasterFilter[]>(() => !lookups ? [] : [
    { key: "generalLedgerId", label: "Ledger", options: opts(lookups.ledgers) },
    { key: "subLedgerId", label: "Sub-ledger", options: opts(lookups.subLedgers) },
    { key: "agentId", label: "Agent", options: opts(lookups.agents) },
    { key: "status", label: "Status", options: Object.entries(STATES).map(([value, label]) => ({ value, label })) },
  ], [lookups]);

  const load = useCallback(async () => {
    if (!lookups) return;
    setBusy(true); setError(""); setData(null);
    try {
      const m = applied.masters;
      setData(await journalApi.register({ companyId: p.companyId, branchId: p.branchId, from: applied.from || undefined, to: applied.to || undefined,
        generalLedgerId: m.generalLedgerId ? Number(m.generalLedgerId) : undefined,
        subLedgerId: m.subLedgerId ? Number(m.subLedgerId) : undefined, agentId: m.agentId ? Number(m.agentId) : undefined,
        status: m.status || undefined, search: appliedSearch || undefined, limit: PAGE_SIZE, offset: page * PAGE_SIZE }));
    } catch (e) { setError((e as Error).message || "Could not load the Journal Voucher Register."); }
    finally { setBusy(false); }
  }, [lookups, applied, appliedSearch, page, p.companyId, p.branchId]);
  useEffect(() => { void load(); }, [load]);

  const overallError = lookupError || error;
  useEffect(() => p.setStatus({ mode: "view", count: data?.total ?? 0, shown: data?.rows.length ?? 0,
    message: overallError || (busy || !data ? "Loading…" : "Ready"), kind: overallError ? "err" : "info",
    hints: ["Filter manual journal vouchers by date and accounting masters", "Select a row to open its journal voucher"] }), [data, overallError, busy, p.setStatus]);

  const apply = () => { setPage(0); setApplied({ ...filters, masters: { ...filters.masters } }); setAppliedSearch(search.trim()); };
  const reset = () => { setFilters(defaults); setApplied(defaults); setSearch(""); setAppliedSearch(""); setPage(0); };
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));
  const start = (data?.total ?? 0) ? page * PAGE_SIZE + 1 : 0, end = Math.min((page + 1) * PAGE_SIZE, data?.total ?? 0);
  const th = "sticky top-0 border-b border-slate-300 bg-slate-100 px-2.5 py-2 text-left text-[11.5px] font-semibold text-slate-600";
  const td = "border-b border-slate-100 px-2.5 py-2 align-top";

  useScreenRefresh(() => { if (!busy) void load(); });
  return <section className="flex min-h-0 min-w-0 flex-1 flex-col">
    <DocHeader title="Journal Voucher Register" branchName={p.branchName} fyCode={p.fyCode} />
    <ReportFilters value={filters} calendar={p.calendar} masters={masters} onChange={setFilters} onApply={apply} onReset={reset} busy={busy || !lookups} />
    <form className="flex shrink-0 flex-wrap items-center gap-3 border-b border-slate-200 px-5 py-2 text-[12px] text-slate-600" onSubmit={(e) => { e.preventDefault(); apply(); }}>
      <label className="flex items-center gap-2">Search
        <input className="input h-8 w-64 text-[12px]" maxLength={60} value={search} placeholder="Voucher no., remarks or narration" onChange={(e) => setSearch(e.target.value)} />
      </label>
      <span>{data ? `${data.total.toLocaleString()} vouchers · ${start.toLocaleString()}–${end.toLocaleString()} shown` : busy ? "Loading register…" : ""}</span>
      <span className="ml-auto flex flex-wrap items-center gap-4">
        <span>Debit total <b className="tabular-nums text-slate-800">{data ? money(data.summary.debitAmount) : "—"}</b></span>
        <span>Credit total <b className="tabular-nums text-slate-800">{data ? money(data.summary.creditAmount) : "—"}</b></span>
        <button type="submit" className="btn" disabled={busy || !lookups}>Search</button>
        <button type="button" className="btn" disabled={!data?.rows.length} onClick={() => data && exportPage(data)}><Download size={13} /> Export page</button>
      </span>
    </form>
    {overallError ? <p role="alert" className="mx-5 mt-3 text-[13px] text-rose-700">{overallError}</p> : null}
    {(applied.masters.generalLedgerId || applied.masters.subLedgerId || applied.masters.agentId) && <p className="mx-5 mt-2 text-[11px] text-slate-500">Master filters select vouchers with a matching journal line; debit and credit columns remain full voucher totals.</p>}
    <div className="lg-scroll min-h-0 flex-1 overflow-auto px-5 py-3">
      {busy && !data ? <p className="text-slate-500">Loading…</p> : data?.rows.length ? <table className="rpt w-full min-w-[900px] border-collapse text-[12.5px]">
        <thead><tr><th className={th}>Voucher date</th><th className={th}>Voucher no.</th><th className={th}>Remarks</th><th className={th}>Status</th><th className={`${th} text-right`}>Lines</th><th className={`${th} text-right`}>Debit</th><th className={`${th} text-right`}>Credit</th></tr></thead>
        <tbody>{data.rows.map((r) => <tr key={r.id} role="link" tabIndex={0} onClick={() => p.onOpenSource("journal", r.id)} onKeyDown={(e) => { if (e.key === "Enter") p.onOpenSource("journal", r.id); }} className="cursor-pointer hover:bg-blue-50">
          <td className={`${td} whitespace-nowrap tabular-nums`}>{date(r.voucherDate, p.calendar)}</td>
          <td className={`${td} whitespace-nowrap font-mono text-blue-700 underline decoration-blue-200 underline-offset-2`}>{r.voucherNumber}</td>
          <td className={td}>{r.remarks || "—"}</td>
          <td className={td}><span className={`rounded px-1.5 py-0.5 text-[10.5px] ${r.state === "POSTED" ? "bg-emerald-50 text-emerald-800" : r.state === "DRAFT" ? "bg-slate-100 text-slate-700" : "bg-amber-50 text-amber-800"}`}>{STATES[r.state] ?? r.state}</span></td>
          <td className={`${td} text-right tabular-nums`}>{r.lineCount}</td><td className={`${td} text-right tabular-nums`}>{money(r.debitAmount)}</td><td className={`${td} text-right tabular-nums`}>{money(r.creditAmount)}</td>
        </tr>)}</tbody>
      </table> : data ? <p className="py-8 text-center text-[13px] text-slate-500">No journal vouchers match these filters.</p> : !lookupError && <p className="text-slate-500">Loading journal masters…</p>}
    </div>
    <div className="flex shrink-0 items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-2 text-[12px] text-slate-600">
      <span>Totals cover all filtered vouchers; CSV exports the current page.</span>
      <div className="flex items-center gap-2"><button className="btn" type="button" disabled={page <= 0 || busy} onClick={() => setPage((v) => Math.max(0, v - 1))}>Previous</button><span>Page {Math.min(page + 1, totalPages)} of {totalPages}</span><button className="btn" type="button" disabled={page + 1 >= totalPages || busy} onClick={() => setPage((v) => v + 1)}>Next</button></div>
    </div>
  </section>;
}
