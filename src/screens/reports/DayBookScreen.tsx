import type { BranchChoice } from "../../types";
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { VOUCHER_TYPES, VOUCHER_TYPE_LABELS, type DayBookResult, type DayBookRow, type DayBookStatus, type VoucherType } from "../../../shared/dayBook";
import { dayBookApi } from "../../api";
import { DateInput } from "../../components/DateInput";
import { DocHeader, groupIN } from "../../components/purchase/Bits";
import { monthsOf, pickInitialMonth, todayLocal } from "../../lib/ledgerReportLayout";
import { adToBs } from "../../lib/nepaliDate";
import type { StatusInfo } from "../../types";
import { useScreenRefresh } from "../../shell/useScreenRefresh";

// Day Book: every voucher of the period in date order, filtered by voucher type (the Journal Voucher screen holds only manual journals).
// Click a line (or press Enter on it) to open the record behind it. Read-only; nothing here changes data.
const PAGE_SIZE = 100;
const HINTS = ["Click a line or press Enter to open the record", "Pick a type to see only those vouchers"];
const th = "px-3 py-2 text-left text-[12px] font-semibold text-slate-600";
const td = "px-3 py-1.5 align-middle";

export default function DayBookScreen(p: {
  companyId: number; branchId: BranchChoice; branchName: string; fyCode: string; fyStart: string; fyEnd: string; calendar: "BS" | "AD";
  initialRange?: { from: string; to: string };
  setStatus: (s: StatusInfo) => void; dirtyRef: MutableRefObject<boolean>; onOpenSource: (screen: string, docId: number) => void;
}) {
  const initial = useMemo(() => p.initialRange ?? pickInitialMonth(monthsOf(p.fyStart, p.fyEnd, p.calendar), todayLocal()), [p.fyStart, p.fyEnd, p.calendar, p.initialRange]);
  const [from, setFrom] = useState(initial?.from ?? p.fyStart);
  const [to, setTo] = useState(initial?.to ?? p.fyEnd);
  const [type, setType] = useState<VoucherType | "ALL">("ALL");
  const [status, setStatus] = useState<DayBookStatus>("POSTED");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<DayBookResult | null>(null);
  const [err, setErr] = useState("");
  const request = useRef(0);

  const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);
  const problem = !isDate(from) || !isDate(to) ? "Enter both dates." : from > to ? "The start date must be on or before the end date." : "";

    const [allBranches, setAllBranches] = useState(false);
  const branchId = p.branchId;
  const load = useCallback(() => {
    const n = ++request.current; // a slower, older answer must not replace a newer one
    setData(null);
    if (problem) { setErr(problem); return; }
    setErr("");
    dayBookApi.get({ companyId: p.companyId, branchId, fiscalYear: p.fyCode, from, to, type, status, search: search.trim(), page, pageSize: PAGE_SIZE })
      .then((r) => { if (n === request.current) setData(r); })
      .catch((e: Error) => { if (n === request.current) setErr(e.message); });
  }, [problem, p.companyId, branchId, p.fyCode, from, to, type, status, search, page]);
  useEffect(load, [load]);
  useEffect(() => { p.dirtyRef.current = false; }, [p.dirtyRef]);
  useEffect(() => p.setStatus({ mode: "view", count: data?.total ?? 0, shown: data?.rows.length ?? 0, message: err || (data ? "Ready" : "Loading…"), kind: err ? "err" : "info", hints: HINTS }), [data, err, p.setStatus]);

  const change = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(1); };
  const date = (v: string) => (p.calendar === "BS" ? adToBs(v) ?? v : v);
  const byType = new Map(data?.types.map((t) => [t.type, t]));
  const allCount = data?.types.reduce((n, t) => n + t.count, 0) ?? 0;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const open = (r: DayBookRow) => p.onOpenSource(r.screen, r.docId);
  const state = (r: DayBookRow) => (!r.posted ? "Draft" : r.isReversal ? "Reversal" : r.isReversed ? "Reversed" : "");

  useScreenRefresh(load);
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <DocHeader title="Day Book" branchName={p.branchName} fyCode={p.fyCode} />
      <div className="flex shrink-0 flex-wrap items-end gap-x-4 gap-y-2 border-b border-slate-200 bg-slate-50 px-5 py-2.5">
        
        <label className="w-[130px] text-[12px] font-medium text-slate-600">From ({p.calendar})
          <DateInput fieldName="From" value={from} onChange={change(setFrom)} calendar={p.calendar} hasError={!isDate(from)} onBlurField={() => {}} />
        </label>
        <label className="w-[130px] text-[12px] font-medium text-slate-600">To ({p.calendar})
          <DateInput fieldName="To" value={to} onChange={change(setTo)} calendar={p.calendar} hasError={!isDate(to)} onBlurField={() => {}} />
        </label>
        <label className="text-[12px] font-medium text-slate-600">Voucher type
          <select className="fld block w-[180px]" value={type} onChange={(e) => change(setType)(e.target.value as VoucherType | "ALL")}>
            <option value="ALL">All types{data ? ` (${allCount})` : ""}</option>
            {VOUCHER_TYPES.map((t) => <option key={t} value={t}>{VOUCHER_TYPE_LABELS[t]}{data ? ` (${byType.get(t)?.count ?? 0})` : ""}</option>)}
          </select>
        </label>
        <label className="text-[12px] font-medium text-slate-600">Status
          <select className="fld block w-[150px]" value={status} onChange={(e) => change(setStatus)(e.target.value as DayBookStatus)}>
            <option value="POSTED">Posted only</option><option value="ALL">Posted + drafts</option><option value="DRAFT">Drafts only</option>
          </select>
        </label>
        <label className="text-[12px] font-medium text-slate-600">Search
          <input className="fld block w-[200px]" value={search} maxLength={60} placeholder="Number or remarks" onChange={(e) => change(setSearch)(e.target.value)} />
        </label>
      </div>
      <div className="lg-scroll min-h-0 flex-1 overflow-auto px-5 py-3">
        {err ? <p role="alert" className="text-rose-700">{err}</p> : !data ? <p className="text-slate-500">Loading…</p> : data.rows.length === 0
          ? <p className="text-slate-500">No vouchers match these filters.</p>
          : (
            <table className="rpt w-full min-w-[860px] border-collapse text-[13px]">
              <thead className="sticky top-0 bg-white">
                <tr className="border-b border-slate-300">
                  <th className={th}>Date</th><th className={th}>Type</th><th className={th}>Voucher no.</th><th className={th}>Particulars</th><th className={th}>Status</th><th className={`${th} text-right`}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={`${r.type === "CASH_BANK" ? "C" : "J"}${r.voucherId}`} tabIndex={0} className="cursor-pointer border-b border-slate-100 hover:bg-slate-50 focus:bg-cobalt-50"
                    onClick={() => open(r)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); open(r); } }}>
                    <td className={`${td} whitespace-nowrap tabular-nums`}>{date(r.date)}</td>
                    <td className={`${td} whitespace-nowrap`}>{VOUCHER_TYPE_LABELS[r.type]}</td>
                    <td className={`${td} whitespace-nowrap font-mono text-[12px] font-semibold text-cobalt-800`}>{r.voucherNumber}</td>
                    <td className={td}>
                      {r.type === "JOURNAL" || r.type === "CASH_BANK" ? r.remarks || r.sourceLabel
                        : <>{r.sourceLabel}{r.remarks && r.remarks !== r.sourceLabel && <span className="ml-2 text-slate-500">{r.remarks}</span>}</>}
                    </td>
                    <td className={`${td} text-slate-600`}>{state(r)}</td>
                    <td className={`${td} text-right tabular-nums`}>{groupIN(r.amount)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-400 font-semibold">
                  <td className="px-3 py-2" colSpan={5}>Total of {data.total} voucher{data.total === 1 ? "" : "s"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{groupIN(data.amount)}</td>
                </tr>
              </tfoot>
            </table>
          )}
      </div>
      {data && pages > 1 && (
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-slate-200 px-5 py-2 text-[12px] text-slate-600">
          <button type="button" className="btn" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft size={13} /> Previous</button>
          <span>Page {page} of {pages}</span>
          <button type="button" className="btn" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next <ChevronRight size={13} /></button>
        </div>
      )}
    </section>
  );
}
