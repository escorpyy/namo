import type { BranchChoice } from "../../types";
import { useCallback, useEffect, useMemo, useState, type MutableRefObject } from "react";
import { Download } from "lucide-react";
import { cashBankApi, type ReceiptPaymentRegisterKind, type ReceiptPaymentRegisterResult } from "../../api";
import { INSTRUMENTS } from "../../../shared/cashBankVoucher";
import { DocHeader, groupIN } from "../../components/purchase/Bits";
import { ReportFilters, emptyReportFilters, type ReportFilterValues, type ReportMasterFilter } from "../../components/reports/ReportFilters";
import { adToBs } from "../../lib/nepaliDate";
import type { StatusInfo } from "../../types";
import { useScreenRefresh } from "../../shell/useScreenRefresh";

const PAGE_SIZE = 100;
const STATES: Record<string, string> = { DRAFT: "Draft", POSTED: "Posted", REVERSED: "Reversed" };
const money = (value: string | number | undefined) => groupIN(Number(value || 0).toFixed(2));
const date = (value: string | null | undefined, calendar: "BS" | "AD") => !value ? "—" : calendar === "BS" ? adToBs(value) ?? value : value;
const csvCell = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
const opts = (rows: { id: number; code: string; name: string }[]) => rows.map((r) => ({ value: r.id, label: `${r.code} · ${r.name}` }));

function exportPage(data: ReceiptPaymentRegisterResult, kind: ReceiptPaymentRegisterKind) {
  const header = ["Date (AD)", "Voucher no.", "Cash / bank account", "Particulars", "Instrument", "Reference", "Receipt", "Payment", "Status"];
  const body = data.rows.map((r) => [r.voucherDate, r.voucherNumber, `${r.cashBankLedgerCode} ${r.cashBankLedgerName}`, r.particulars, r.instrumentType ?? "", r.payeeReference || r.chequeNumber || "", r.receiptAmount, r.paymentAmount, STATES[r.status] ?? r.status].map(csvCell).join(","));
  const blob = new Blob(["\uFEFF" + [header.map(csvCell).join(","), ...body].join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url; a.download = `${kind.toLowerCase()}-register.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function ReceiptPaymentRegisterScreen(p: {
  companyId: number; branchId: BranchChoice; branchName: string; fyCode: string; fyStart: string; fyEnd: string; calendar: "BS" | "AD";
  setStatus: (s: StatusInfo) => void; dirtyRef: MutableRefObject<boolean>; onOpenSource: (screen: string, id: number) => void;
}) {
  const [lookups, setLookups] = useState<Awaited<ReturnType<typeof cashBankApi.lookups>> | null>(null);
  const [lookupError, setLookupError] = useState("");
  const defaults = useMemo(() => emptyReportFilters(p.fyStart, p.fyEnd), [p.fyStart, p.fyEnd]);
  const [filters, setFilters] = useState<ReportFilterValues>(defaults), [applied, setApplied] = useState<ReportFilterValues>(defaults);
  const [kind, setKind] = useState<ReceiptPaymentRegisterKind>("BOTH"), [appliedKind, setAppliedKind] = useState<ReceiptPaymentRegisterKind>("BOTH");
  const [search, setSearch] = useState(""), [appliedSearch, setAppliedSearch] = useState("");
  const [page, setPage] = useState(0), [data, setData] = useState<ReceiptPaymentRegisterResult | null>(null);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    cashBankApi.lookups(p.companyId).then((r) => { if (live) setLookups(r); }).catch((e: Error) => { if (live) setLookupError(e.message || "Could not load accounting masters."); });
    return () => { live = false; };
  }, [p.companyId]);
  useEffect(() => { p.dirtyRef.current = false; }, [p.dirtyRef]);

  const masters = useMemo<ReportMasterFilter[]>(() => !lookups ? [] : [
    { key: "cashBankLedgerId", label: "Cash / bank", options: opts(lookups.cashBankLedgers) },
    { key: "generalLedgerId", label: "Particular ledger", options: opts(lookups.ledgers.filter((x) => !x.isCashOrBank)) },
    { key: "subLedgerId", label: "Sub-ledger", options: opts(lookups.subLedgers) },
    { key: "instrumentType", label: "Instrument", options: INSTRUMENTS.map((x) => ({ value: x.value, label: x.label })) },
    { key: "status", label: "Status", options: Object.entries({ POSTED: "Posted", REVERSED: "Reversed", DRAFT: "Draft", ALL: "All statuses" }).map(([value, label]) => ({ value, label })) },
  ], [lookups]);

  const load = useCallback(async () => {
    if (!lookups) return;
    setBusy(true); setError(""); setData(null);
    try {
      const m = applied.masters;
      setData(await cashBankApi.register({ companyId: p.companyId, branchId: p.branchId, fiscalYear: p.fyCode, from: applied.from || undefined, to: applied.to || undefined,
        kind: appliedKind, cashBankLedgerId: m.cashBankLedgerId ? Number(m.cashBankLedgerId) : undefined, generalLedgerId: m.generalLedgerId ? Number(m.generalLedgerId) : undefined,
        subLedgerId: m.subLedgerId ? Number(m.subLedgerId) : undefined, instrumentType: m.instrumentType || undefined, status: m.status || "POSTED",
        search: appliedSearch || undefined, limit: PAGE_SIZE, offset: page * PAGE_SIZE }));
    } catch (e) { setError((e as Error).message || "Could not load the Receipt / Payment Register."); }
    finally { setBusy(false); }
  }, [lookups, applied, appliedKind, appliedSearch, page, p.companyId, p.branchId, p.fyCode]);
  useEffect(() => { void load(); }, [load]);

  const overallError = lookupError || error;
  useEffect(() => p.setStatus({ mode: "view", count: data?.total ?? 0, shown: data?.rows.length ?? 0,
    message: overallError || (busy || !data ? "Loading…" : "Ready"), kind: overallError ? "err" : "info",
    hints: ["Posted vouchers only by default", "Receipt = money in · Payment = money out", "Select a row to open the source voucher"] }), [data, overallError, busy, p.setStatus]);

  const apply = () => { setPage(0); setApplied({ ...filters, masters: { ...filters.masters } }); setAppliedKind(kind); setAppliedSearch(search.trim()); };
  const reset = () => { setFilters(defaults); setApplied(defaults); setKind("BOTH"); setAppliedKind("BOTH"); setSearch(""); setAppliedSearch(""); setPage(0); };
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));
  const start = (data?.total ?? 0) ? page * PAGE_SIZE + 1 : 0, end = Math.min((page + 1) * PAGE_SIZE, data?.total ?? 0);
  const th = "sticky top-0 border-b border-slate-300 bg-slate-100 px-2.5 py-2 text-left text-[11.5px] font-semibold text-slate-600";
  const td = "border-b border-slate-100 px-2.5 py-2 align-top";
  const title = appliedKind === "RECEIPT" ? "Receipt Register" : appliedKind === "PAYMENT" ? "Payment Register" : "Receipt / Payment Register";

  useScreenRefresh(() => { if (!busy) void load(); });
  return <section className="flex min-h-0 min-w-0 flex-1 flex-col">
    <DocHeader title={title} branchName={p.branchName} fyCode={p.fyCode} />
    <ReportFilters value={filters} calendar={p.calendar} masters={masters} onChange={setFilters} onApply={apply} onReset={reset} busy={busy || !lookups} />
    <form className="flex shrink-0 flex-wrap items-end gap-3 border-b border-slate-200 bg-white px-5 py-2.5 text-[12px] text-slate-600" onSubmit={(e) => { e.preventDefault(); apply(); }}>
      <label className="min-w-40 font-medium">Register
        <select className="input mt-0.5 h-8 w-full text-[12px]" value={kind} onChange={(e) => setKind(e.target.value as ReceiptPaymentRegisterKind)}>
          <option value="BOTH">Receipts & Payments</option><option value="RECEIPT">Receipts only</option><option value="PAYMENT">Payments only</option>
        </select>
      </label>
      <label className="min-w-56 font-medium">Search
        <input className="input mt-0.5 h-8 w-full text-[12px]" maxLength={80} value={search} placeholder="Voucher, account, reference or narration" onChange={(e) => setSearch(e.target.value)} />
      </label>
      <span className="self-center text-slate-500">{data ? `${data.total.toLocaleString()} vouchers · ${start.toLocaleString()}–${end.toLocaleString()} shown` : busy ? "Loading register…" : ""}</span>
      <span className="ml-auto flex flex-wrap items-center gap-4">
        <span className="text-emerald-700">Receipts <b className="tabular-nums">{data ? money(data.summary.receipts) : "—"}</b></span>
        <span className="text-rose-700">Payments <b className="tabular-nums">{data ? money(data.summary.payments) : "—"}</b></span>
        <button type="submit" className="btn" disabled={busy || !lookups}>Search</button>
        <button type="button" className="btn" disabled={!data?.rows.length} onClick={() => data && exportPage(data, appliedKind)}><Download size={13} /> Export page</button>
      </span>
    </form>
    {overallError ? <p role="alert" className="mx-5 mt-3 text-[13px] text-rose-700">{overallError}</p> : null}
    <div className="lg-scroll min-h-0 flex-1 overflow-auto px-5 py-3">
      {busy && !data ? <p className="text-slate-500">Loading…</p> : data?.rows.length ? <table className="rpt w-full min-w-[1250px] border-collapse text-[12.5px]">
        <thead><tr><th className={th}>Date</th><th className={th}>Voucher no.</th><th className={th}>Cash / bank</th><th className={th}>Particulars</th><th className={th}>Instrument</th><th className={th}>Reference</th><th className={`${th} text-right`}>Receipt</th><th className={`${th} text-right`}>Payment</th><th className={th}>Status</th></tr></thead>
        <tbody>{data.rows.map((r) => <tr key={r.id} role="link" tabIndex={0} onClick={() => p.onOpenSource("cash-bank", r.id)} onKeyDown={(e) => { if (e.key === "Enter") p.onOpenSource("cash-bank", r.id); }} className="cursor-pointer hover:bg-blue-50">
          <td className={`${td} whitespace-nowrap tabular-nums`}>{date(r.voucherDate, p.calendar)}</td><td className={`${td} whitespace-nowrap font-mono text-blue-700 underline decoration-blue-200 underline-offset-2`}>{r.voucherNumber}</td>
          <td className={td}>{r.cashBankLedgerCode} — {r.cashBankLedgerName}</td><td className={td}>{r.particulars}{r.remarks && <div className="text-[11px] text-slate-500">{r.remarks}</div>}</td>
          <td className={td}>{r.instrumentType ? `${r.instrumentType}${r.chequeNumber ? ` · ${r.chequeNumber}` : ""}` : "—"}</td><td className={td}>{r.payeeReference || "—"}</td>
          <td className={`${td} text-right tabular-nums text-emerald-700`}>{Number(r.receiptAmount) ? money(r.receiptAmount) : "—"}</td><td className={`${td} text-right tabular-nums text-rose-700`}>{Number(r.paymentAmount) ? money(r.paymentAmount) : "—"}</td>
          <td className={td}><span className={`rounded px-1.5 py-0.5 text-[10.5px] ${r.status === "POSTED" ? "bg-emerald-50 text-emerald-800" : r.status === "DRAFT" ? "bg-slate-100 text-slate-700" : "bg-amber-50 text-amber-800"}`}>{STATES[r.status] ?? r.status}</span></td>
        </tr>)}</tbody>
      </table> : data ? <p className="py-8 text-center text-[13px] text-slate-500">No receipts or payments match these filters.</p> : !lookupError && <p className="text-slate-500">Loading accounting masters…</p>}
    </div>
    <div className="flex shrink-0 items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-2 text-[12px] text-slate-600"><span>Totals cover all filtered vouchers; CSV exports the current page. Click a row to inspect its lines and bill allocations.</span>
      <div className="flex items-center gap-2"><button className="btn" type="button" disabled={page <= 0 || busy} onClick={() => setPage((v) => Math.max(0, v - 1))}>Previous</button><span>Page {Math.min(page + 1, totalPages)} of {totalPages}</span><button className="btn" type="button" disabled={page + 1 >= totalPages || busy} onClick={() => setPage((v) => v + 1)}>Next</button></div>
    </div>
  </section>;
}
