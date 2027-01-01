import type { BranchChoice } from "../../types";
import { useCallback, useEffect, useMemo, useState, type MutableRefObject } from "react";
import { Download } from "lucide-react";
import { financialNoteApi, type FinancialNoteKind, type FinancialNoteRegisterResult } from "../../api";
import { DocHeader, groupIN } from "../../components/purchase/Bits";
import { ReportFilters, emptyReportFilters, type ReportFilterValues, type ReportMasterFilter } from "../../components/reports/ReportFilters";
import { adToBs } from "../../lib/nepaliDate";
import type { StatusInfo } from "../../types";
import { useScreenRefresh } from "../../shell/useScreenRefresh";

const PAGE_SIZE = 100;
const STATES = { POSTED: "Posted", REVERSED: "Reversed" } as const;
const money = (value: string | number | undefined) => groupIN(Number(value || 0).toFixed(2));
const date = (value: string | null | undefined, calendar: "BS" | "AD") => !value ? "—" : calendar === "BS" ? adToBs(value) ?? value : value;
const opts = (rows: { id: number; code: string; name: string }[]) => rows.map((r) => ({ value: r.id, label: r.name }));
const csvCell = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;

function exportPage(data: FinancialNoteRegisterResult, kind: FinancialNoteKind) {
  const party = kind === "CREDIT" ? "Customer" : "Vendor";
  const header = ["Note date (AD)", "Note number", party, "Sub-ledger", "Party reference", "Reason", "Journal voucher", "Status", "Total amount", "Applied amount", "Available amount"];
  const body = data.rows.map((r) => [r.noteDate, r.noteNumber, r.partyName, r.subLedgerName, r.partyReferenceNo, r.reason, r.voucherNumber, STATES[r.state], r.totalAmount, r.appliedAmount, r.availableAmount].map(csvCell).join(","));
  const blob = new Blob(["\uFEFF" + [header.map(csvCell).join(","), ...body].join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url; a.download = kind === "CREDIT" ? "credit-note-register.csv" : "debit-note-register.csv"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function FinancialNoteRegisterScreen(p: {
  kind: FinancialNoteKind; companyId: number; branchId: BranchChoice; branchName: string; fyCode: string; fyStart: string; fyEnd: string; calendar: "BS" | "AD";
  setStatus: (s: StatusInfo) => void; dirtyRef: MutableRefObject<boolean>; onOpenSource: (screen: string, id: number) => void;
}) {
  const isCredit = p.kind === "CREDIT", partyLabel = isCredit ? "Customer" : "Vendor";
  const title = isCredit ? "Credit Note Register" : "Debit Note Register";
  const [lookups, setLookups] = useState<Awaited<ReturnType<typeof financialNoteApi.lookups>> | null>(null);
  const [lookupError, setLookupError] = useState("");
  const defaults = useMemo(() => emptyReportFilters(p.fyStart, p.fyEnd), [p.fyStart, p.fyEnd]);
  const [filters, setFilters] = useState<ReportFilterValues>(defaults), [applied, setApplied] = useState<ReportFilterValues>(defaults);
  const [search, setSearch] = useState(""), [appliedSearch, setAppliedSearch] = useState("");
  const [page, setPage] = useState(0), [data, setData] = useState<FinancialNoteRegisterResult | null>(null);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    financialNoteApi.lookups(p.companyId, p.kind).then((r) => { if (live) setLookups(r); })
      .catch((e: Error) => { if (live) setLookupError(e.message || `Could not load ${partyLabel.toLowerCase()} masters.`); });
    return () => { live = false; };
  }, [p.companyId, p.kind, partyLabel]);
  useEffect(() => { p.dirtyRef.current = false; }, [p.dirtyRef]);

  const masters = useMemo<ReportMasterFilter[]>(() => !lookups ? [] : [
    { key: "partyGLId", label: partyLabel, options: opts(lookups.parties) },
    { key: "subLedgerId", label: "Sub-ledger", options: opts(lookups.subLedgers) },
    { key: "adjustmentGLId", label: "Adjustment ledger", options: opts(lookups.ledgers) },
    { key: "status", label: "Status", options: Object.entries(STATES).map(([value, label]) => ({ value, label })) },
  ], [lookups, partyLabel]);

  const load = useCallback(async () => {
    if (!lookups) return;
    setBusy(true); setError(""); setData(null);
    try {
      const m = applied.masters;
      setData(await financialNoteApi.register({ companyId: p.companyId, branchId: p.branchId, kind: p.kind,
        from: applied.from || undefined, to: applied.to || undefined,
        partyGLId: m.partyGLId ? Number(m.partyGLId) : undefined,
        subLedgerId: m.subLedgerId ? Number(m.subLedgerId) : undefined,
        adjustmentGLId: m.adjustmentGLId ? Number(m.adjustmentGLId) : undefined,
        status: m.status || undefined, search: appliedSearch || undefined, limit: PAGE_SIZE, offset: page * PAGE_SIZE }));
    } catch (e) { setError((e as Error).message || `Could not load the ${title}.`); }
    finally { setBusy(false); }
  }, [lookups, applied, appliedSearch, page, p.companyId, p.branchId, p.kind, title]);
  useEffect(() => { void load(); }, [load]);

  const overallError = lookupError || error;
  useEffect(() => p.setStatus({ mode: "view", count: data?.total ?? 0, shown: data?.rows.length ?? 0,
    message: overallError || (busy || !data ? "Loading…" : "Ready"), kind: overallError ? "err" : "info",
    hints: [`Filter ${title.toLowerCase()} by date and related masters`, "Select a row to open its financial note"] }), [data, overallError, busy, p.setStatus, title]);

  const apply = () => { setPage(0); setApplied({ ...filters, masters: { ...filters.masters } }); setAppliedSearch(search.trim()); };
  const reset = () => { setFilters(defaults); setApplied(defaults); setSearch(""); setAppliedSearch(""); setPage(0); };
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));
  const start = (data?.total ?? 0) ? page * PAGE_SIZE + 1 : 0, end = Math.min((page + 1) * PAGE_SIZE, data?.total ?? 0);
  const th = "sticky top-0 border-b border-slate-300 bg-slate-100 px-2.5 py-2 text-left text-[11.5px] font-semibold text-slate-600";
  const td = "border-b border-slate-100 px-2.5 py-2 align-top";
  const openScreen = isCredit ? "credit-note" : "debit-note";

  useScreenRefresh(() => { if (!busy) void load(); });
  return <section className="flex min-h-0 min-w-0 flex-1 flex-col">
    <DocHeader title={title} branchName={p.branchName} fyCode={p.fyCode} />
    <ReportFilters value={filters} calendar={p.calendar} masters={masters} onChange={setFilters} onApply={apply} onReset={reset} busy={busy || !lookups} />
    <form className="flex shrink-0 flex-wrap items-center gap-3 border-b border-slate-200 px-5 py-2 text-[12px] text-slate-600" onSubmit={(e) => { e.preventDefault(); apply(); }}>
      <label className="flex items-center gap-2">Search
        <input className="input h-8 w-64 text-[12px]" maxLength={60} value={search} placeholder="Note no., reference or reason" onChange={(e) => setSearch(e.target.value)} />
      </label>
      <span>{data ? `${data.total.toLocaleString()} notes · ${start.toLocaleString()}–${end.toLocaleString()} shown` : busy ? "Loading register…" : ""}</span>
      <span className="ml-auto flex flex-wrap items-center gap-4">
        <span>Total <b className="tabular-nums text-slate-800">{data ? money(data.summary.totalAmount) : "—"}</b></span>
        <span>Applied <b className="tabular-nums text-slate-800">{data ? money(data.summary.appliedAmount) : "—"}</b></span>
        <span>Available <b className="tabular-nums text-slate-800">{data ? money(data.summary.availableAmount) : "—"}</b></span>
        <button type="submit" className="btn" disabled={busy || !lookups}>Search</button>
        <button type="button" className="btn" disabled={!data?.rows.length} onClick={() => data && exportPage(data, p.kind)}><Download size={13} /> Export page</button>
      </span>
    </form>
    {overallError ? <p role="alert" className="mx-5 mt-3 text-[13px] text-rose-700">{overallError}</p> : null}
    {applied.masters.adjustmentGLId && <p className="mx-5 mt-2 text-[11px] text-slate-500">Adjustment ledger selects notes with a matching journal line; amounts shown remain the full note totals.</p>}
    <div className="lg-scroll min-h-0 flex-1 overflow-auto px-5 py-3">
      {busy && !data ? <p className="text-slate-500">Loading…</p> : data?.rows.length ? <table className="rpt w-full min-w-[1150px] border-collapse text-[12.5px]">
        <thead><tr><th className={th}>Note date</th><th className={th}>Note no.</th><th className={th}>{partyLabel}</th><th className={th}>Sub-ledger</th><th className={th}>Party reference</th><th className={th}>Reason</th><th className={th}>Journal voucher</th><th className={th}>Status</th><th className={`${th} text-right`}>Total</th><th className={`${th} text-right`}>Applied</th><th className={`${th} text-right`}>Available</th></tr></thead>
        <tbody>{data.rows.map((r) => <tr key={r.id} role="link" tabIndex={0} onClick={() => p.onOpenSource(openScreen, r.id)} onKeyDown={(e) => { if (e.key === "Enter") p.onOpenSource(openScreen, r.id); }} className="cursor-pointer hover:bg-blue-50">
          <td className={`${td} whitespace-nowrap tabular-nums`}>{date(r.noteDate, p.calendar)}</td>
          <td className={`${td} whitespace-nowrap font-mono text-blue-700 underline decoration-blue-200 underline-offset-2`}>{r.noteNumber}</td>
          <td className={td}><span className="font-mono text-[11px] text-slate-500">{r.partyCode}</span> {r.partyName}</td>
          <td className={td}>{r.subLedgerName ? <>{r.subLedgerCode && <span className="font-mono text-[11px] text-slate-500">{r.subLedgerCode} · </span>}{r.subLedgerName}</> : "—"}</td>
          <td className={td}>{r.partyReferenceNo || "—"}</td><td className={td}>{r.reason}</td><td className={`${td} font-mono`}>{r.voucherNumber || "—"}</td>
          <td className={td}><span className={`rounded px-1.5 py-0.5 text-[10.5px] ${r.state === "POSTED" ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"}`}>{STATES[r.state] ?? r.state}</span></td>
          <td className={`${td} text-right tabular-nums`}>{money(r.totalAmount)}</td><td className={`${td} text-right tabular-nums`}>{money(r.appliedAmount)}</td><td className={`${td} text-right font-medium tabular-nums`}>{money(r.availableAmount)}</td>
        </tr>)}</tbody>
      </table> : data ? <p className="py-8 text-center text-[13px] text-slate-500">No {title.toLowerCase()} records match these filters.</p> : !lookupError && <p className="text-slate-500">Loading note masters…</p>}
    </div>
    <div className="flex shrink-0 items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-2 text-[12px] text-slate-600">
      <span>Totals cover all filtered notes; CSV exports the current page.</span>
      <div className="flex items-center gap-2"><button className="btn" type="button" disabled={page <= 0 || busy} onClick={() => setPage((v) => Math.max(0, v - 1))}>Previous</button><span>Page {Math.min(page + 1, totalPages)} of {totalPages}</span><button className="btn" type="button" disabled={page + 1 >= totalPages || busy} onClick={() => setPage((v) => v + 1)}>Next</button></div>
    </div>
  </section>;
}
