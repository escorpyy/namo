import type { BranchChoice } from "../../types";
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { ArrowLeft, BookOpen, ChevronLeft, ChevronRight, Printer } from "lucide-react";
import { cashBankApi, ledgerReportApi, type CbLookups, type LedgerReportResult, type LedgerReportSummary } from "../../api";
import { DateInput } from "../../components/DateInput";
import { adToBs } from "../../lib/nepaliDate";
import { amount, balanceOf, fmtMinor, minor, monthsOf, pickInitialMonth, todayLocal, voucherRef } from "../../lib/ledgerReportLayout";
import { summarizeCashLedgers } from "../../lib/cashReports";
import type { StatusInfo } from "../../types";
import { useScreenRefresh } from "../../shell/useScreenRefresh";

const PAGE_SIZE = 100;
type Props = {
  companyName?: string; companyId: number; branchId: BranchChoice; branchName: string; fyCode: string; fyStart: string; fyEnd: string; calendar: "BS" | "AD";
  setStatus: (s: StatusInfo) => void; dirtyRef: MutableRefObject<boolean>;
  onOpenSource: (screen: string, docId: number) => void;
};
const dateLabel = (value: string, calendar: "BS" | "AD") => calendar === "BS" ? (adToBs(value) ?? value).replace(/-/g, ".") : value;

export default function CashReportsScreen(p: Props) {
  const branchId = p.branchId;
  const initial = pickInitialMonth(monthsOf(p.fyStart, p.fyEnd, p.calendar), todayLocal());
  const [from, setFrom] = useState(initial?.from ?? p.fyStart), [to, setTo] = useState(initial?.to ?? p.fyEnd);
  const [lookups, setLookups] = useState<CbLookups | null>(null);
  const [summary, setSummary] = useState<LedgerReportResult | null>(null), [book, setBook] = useState<LedgerReportResult | null>(null);
  const [view, setView] = useState<"summary" | "book">("summary"), [selectedId, setSelectedId] = useState<number | null>(null);
  const [page, setPage] = useState(1), [loading, setLoading] = useState(false), [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const requestNo = useRef(0);
  const ledgerById = useMemo(() => new Map((lookups?.cashBankLedgers ?? []).map((l) => [l.id, l])), [lookups]);
  const totals = useMemo(() => summarizeCashLedgers(summary?.summary ?? []), [summary]);
  const selectedLedger = selectedId == null ? null : ledgerById.get(selectedId) ?? null;
  const validateRange = () => {
    if (!from || !to || from > to) return "Choose a valid start and end date.";
    if (from < p.fyStart || to > p.fyEnd) return `Choose dates within fiscal year ${p.fyCode} (${p.fyStart} to ${p.fyEnd}).`;
    return "";
  };

  const loadSummary = useCallback(async () => {
    const problem = validateRange();
    if (problem) { setError(problem); return; }
    const current = ++requestNo.current;
    setLoading(true); setError("");
    try {
      const lookup = lookups ?? await cashBankApi.lookups(p.companyId);
      if (!lookups) setLookups(lookup);
      const ids = lookup.cashBankLedgers.filter((l) => l.isActive).map((l) => l.id);
      if (!ids.length) { setSummary(null); setBook(null); setLoading(false); return; }
      const result = await ledgerReportApi.get({ companyId: p.companyId, branchId, fiscalYear: p.fyCode, from, to,
        ledgerIds: ids.join(","), page: 1, pageSize: 20, status: "POSTED", voucherType: "ALL" });
      if (current === requestNo.current) { setSummary(result); setBook(null); }
    } catch (e) { if (current === requestNo.current) setError((e as Error).message); }
    finally { if (current === requestNo.current) setLoading(false); }
  }, [lookups, p.companyId, branchId, p.fyCode, p.fyStart, p.fyEnd, from, to]);

  const loadBook = useCallback(async (ledgerId: number, pageNo = 1) => {
    const problem = validateRange();
    if (problem) { setError(problem); return; }
    const current = ++requestNo.current;
    setLoading(true); setError("");
    try {
      const result = await ledgerReportApi.get({ companyId: p.companyId, branchId, fiscalYear: p.fyCode, from, to,
        ledgerIds: String(ledgerId), page: pageNo, pageSize: PAGE_SIZE, status: "POSTED", voucherType: "ALL" });
      if (current === requestNo.current) { setBook(result); setPage(pageNo); }
    } catch (e) { if (current === requestNo.current) setError((e as Error).message); }
    finally { if (current === requestNo.current) setLoading(false); }
  }, [p.companyId, branchId, p.fyCode, p.fyStart, p.fyEnd, from, to]);

  useEffect(() => { p.dirtyRef.current = false; void loadSummary(); }, [p.companyId, branchId, p.fyCode]);
  useEffect(() => {
    const count = view === "book" ? book?.total ?? 0 : summary?.summary.length ?? 0;
    p.setStatus({ mode: "view", count, shown: count, message: error || (loading ? "Running cash report…" : (summary || book) ? "Cash report ready" : "Choose a period"), kind: error ? "err" : "info",
      hints: ["Posted entries only", "Cash/bank ledgers only", "Opening + receipts − payments = closing"] });
  }, [view, summary, book, loading, error]);

  const refresh = () => view === "book" && selectedId != null ? void loadBook(selectedId, page) : void loadSummary();
  const openBook = (id: number) => { setSelectedId(id); setView("book"); setPage(1); void loadBook(id, 1); };
  const returnToSummary = () => { setView("summary"); setBook(null); setError(""); };
  const print = () => {
    document.body.classList.add("printing-fs");
    window.addEventListener("afterprint", () => document.body.classList.remove("printing-fs"), { once: true });
    window.print();
  };
  const activeLedgers = lookups?.cashBankLedgers.filter((l) => l.isActive) ?? [];
  const visibleSummary = (summary?.summary ?? []).filter((r) => `${r.code} ${r.name}`.toLowerCase().includes(search.trim().toLowerCase()));
  const negative = (summary?.summary ?? []).filter((r) => minor(r.closing) < 0n);
  const negativeRows = (book?.rows ?? []).filter((r) => minor(r.running) < 0n);
  const pages = Math.max(1, Math.ceil((book?.total ?? 0) / PAGE_SIZE));

  useScreenRefresh(() => { if (!loading) refresh(); });
  return <main className="flex-1 min-w-0 flex flex-col bg-slate-50">
    <div className="border-b bg-white px-5 py-3 flex flex-wrap items-center gap-3">
      <div>
        <div className="text-[11px] font-semibold uppercase tracking-wide text-blue-700">Cash management</div>
        <h1 className="text-lg font-semibold text-slate-800">Cash Reports</h1>
        <p className="text-xs text-slate-500">{p.branchName} · {p.fyCode} · posted cash and bank activity</p>
      </div>
      {view === "book" && <button className="btn h-8" onClick={returnToSummary}><ArrowLeft size={14} /> Summary</button>}
      {view === "book" && <label className="text-xs text-slate-600">Account <select className="input h-8 ml-1" value={selectedId ?? ""} onChange={(e) => { const id = Number(e.target.value); if (id) { setSelectedId(id); setPage(1); void loadBook(id, 1); } }}>
        {activeLedgers.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
      </select></label>}
      <div className="ml-auto flex flex-wrap items-end gap-2">
        
        <label className="text-xs text-slate-600">From <DateInput fieldName="cashReportFrom" value={from} onChange={setFrom} calendar={p.calendar} hasError={!!error} onBlurField={() => undefined} /></label>
        <label className="text-xs text-slate-600">To <DateInput fieldName="cashReportTo" value={to} onChange={setTo} calendar={p.calendar} hasError={!!error} onBlurField={() => undefined} /></label>
        {(summary || book) && <button className="btn h-8" onClick={print}><Printer size={14} /> Print</button>}
      </div>
    </div>
    {error && <div className="mx-5 mt-3 rounded border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</div>}
    {negative.length > 0 && view === "summary" && <div className="mx-5 mt-3 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
      Negative closing balance on {negative.map((r) => r.name).join(", ")}. Review the account book; a credit balance may mean cash overdrawn or an overdrawn bank account.
    </div>}
    {negativeRows.length > 0 && view === "book" && <div className="mx-5 mt-3 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
      {negativeRows.length} displayed transaction{negativeRows.length === 1 ? " has" : "s have"} a negative running balance. Check the dates and posted cash entries.
    </div>}
    <div className="p-5 overflow-auto">
      <div className="fs-print min-w-[760px] rounded border bg-white shadow-sm">
        <div className="border-b px-4 py-4 text-center">
          {p.companyName && <div className="text-base font-bold text-slate-900">{p.companyName}</div>}
          <div className="font-semibold text-slate-800">{view === "book" ? `${selectedLedger?.name ?? "Cash / Bank"} Book` : "Cash and Bank Receipts & Payments"}</div>
          <div className="text-xs font-medium uppercase text-slate-600">{dateLabel(from, p.calendar)} to {dateLabel(to, p.calendar)}</div>
          <div className="text-xs text-slate-500">NPR · {p.fyCode} · Posted transactions only</div>
        </div>
        {loading && <div className="p-3 text-center text-xs text-slate-500">Loading report…</div>}
        {!loading && activeLedgers.length === 0 && lookups && <div className="p-8 text-center text-sm text-slate-500">No active ledgers are flagged as Cash or bank. Set the Cash or bank flag in the Ledger Master to include accounts here.</div>}
        {view === "summary" && summary && <>
          <div className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-4">
            <Metric label="Opening balance" value={balanceOf(totals.opening)} />
            <Metric label="Receipts" value={fmtMinor(totals.receipts)} tone="text-emerald-700" />
            <Metric label="Payments" value={fmtMinor(totals.payments)} tone="text-rose-700" />
            <Metric label="Closing balance" value={balanceOf(totals.closing)} />
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t px-4 py-3">
            <BookOpen size={16} className="text-blue-700" />
            <div className="text-sm font-semibold text-slate-800">Cash / bank books</div>
            <label className="ml-auto text-xs text-slate-600">Search accounts <input className="input h-8 ml-1" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Code or name" /></label>
          </div>
          {visibleSummary.length === 0 ? <div className="p-6 text-center text-sm text-slate-500">No posted cash/bank movements for this period.</div> : <div className="overflow-auto">
            <table className="rpt w-full min-w-[720px] text-sm"><thead><tr className="bg-slate-700 text-left text-xs text-white"><th className="px-3 py-2">Ledger</th><th className="px-3 py-2 text-right">Opening</th><th className="px-3 py-2 text-right">Receipts</th><th className="px-3 py-2 text-right">Payments</th><th className="px-3 py-2 text-right">Closing</th><th className="px-3 py-2" /></tr></thead>
              <tbody>{visibleSummary.map((r) => <SummaryRow key={r.generalLedgerId} row={r} onOpen={() => openBook(r.generalLedgerId)} />)}</tbody>
              <tfoot><SummaryTotal rows={summary.summary} /></tfoot>
            </table>
          </div>}
          <div className="border-t px-4 py-3 text-xs text-slate-500">Receipts and payments are the debit and credit movement of flagged cash/bank ledgers. Select a ledger to trace posted vouchers and running balances.</div>
        </>}
        {view === "book" && book && <>
          <div className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-4">
            <Metric label="Opening" value={balanceOf(minor(book.summary[0]?.opening ?? "0"))} />
            <Metric label="Receipts" value={amount(book.summary[0]?.debit ?? "0")} tone="text-emerald-700" />
            <Metric label="Payments" value={amount(book.summary[0]?.credit ?? "0")} tone="text-rose-700" />
            <Metric label="Closing" value={balanceOf(minor(book.summary[0]?.closing ?? "0"))} />
          </div>
          {book.rows.length === 0 ? <div className="p-8 text-center text-sm text-slate-500">No posted transactions in this account for the selected period.</div> : <div className="overflow-auto">
            <table className="rpt w-full min-w-[980px] text-xs"><thead><tr className="bg-slate-700 text-left text-white"><th className="px-3 py-2">Date</th><th className="px-3 py-2">Voucher</th><th className="px-3 py-2">Particulars</th><th className="px-3 py-2 text-right">Receipt</th><th className="px-3 py-2 text-right">Payment</th><th className="px-3 py-2 text-right">Running balance</th><th className="px-3 py-2 text-right">Source</th></tr></thead>
              <tbody>{book.rows.map((r) => <tr key={`${r.kind}-${r.lineId}`} data-tone={minor(r.running) < 0n ? "warn" : undefined} className={`border-t hover:bg-blue-50 ${minor(r.running) < 0n ? "bg-rose-50" : ""}`}>
                <td className="whitespace-nowrap px-3 py-2">{dateLabel(r.d, p.calendar)}</td>
                <td className="whitespace-nowrap px-3 py-2 font-medium">{voucherRef(r)}</td>
                <td className="px-3 py-2">{r.narration || r.remarks || `${r.sourceLabel} ${r.sourceNumber}`}</td>
                <td className="px-3 py-2 text-right tabular-nums text-emerald-700">{minor(r.debit) ? amount(r.debit) : "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums text-rose-700">{minor(r.credit) ? amount(r.credit) : "—"}</td>
                <td className={`px-3 py-2 text-right tabular-nums font-medium ${minor(r.running) < 0n ? "text-rose-700" : ""}`}>{balanceOf(minor(r.running))}</td>
                <td className="px-3 py-2 text-right">{r.sourceId > 0 ? <button className="text-blue-700 underline" onClick={() => p.onOpenSource(r.sourceScreen, r.sourceId)}>Open</button> : "—"}</td>
              </tr>)}</tbody>
            </table>
          </div>}
          <div className="flex items-center justify-between border-t px-4 py-3 text-xs text-slate-600">
            <span>{book.total.toLocaleString()} posted entries · page {page} of {pages}</span>
            <div className="flex gap-2"><button className="btn h-7" disabled={loading || page <= 1} onClick={() => void loadBook(selectedId!, page - 1)}><ChevronLeft size={14} /> Previous</button><button className="btn h-7" disabled={loading || page >= pages} onClick={() => void loadBook(selectedId!, page + 1)}>Next <ChevronRight size={14} /></button></div>
          </div>
        </>}
        {!loading && view === "summary" && !summary && activeLedgers.length > 0 && <div className="p-8 text-center text-sm text-slate-500">Press F5 to load the selected period.</div>}
      </div>
    </div>
  </main>;
}

function Metric({ label, value, tone = "text-slate-900" }: { label: string; value: string; tone?: string }) {
  return <div className="rounded border bg-slate-50 px-3 py-2"><div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</div><div className={`mt-1 text-base font-semibold tabular-nums ${tone}`}>{value}</div></div>;
}
function SummaryRow({ row, onOpen }: { row: LedgerReportSummary; onOpen: () => void }) {
  return <tr className="border-t hover:bg-blue-50">
    <td className="px-3 py-2"><button className="text-left font-medium text-blue-800 hover:underline" onClick={onOpen}>{row.name}</button></td>
    <td className="px-3 py-2 text-right tabular-nums">{balanceOf(minor(row.opening))}</td>
    <td className="px-3 py-2 text-right tabular-nums text-emerald-700">{amount(row.debit)}</td>
    <td className="px-3 py-2 text-right tabular-nums text-rose-700">{amount(row.credit)}</td>
    <td className={`px-3 py-2 text-right tabular-nums font-medium ${minor(row.closing) < 0n ? "text-rose-700" : ""}`}>{balanceOf(minor(row.closing))}</td>
    <td className="px-3 py-2 text-right"><button className="btn h-7" onClick={onOpen}>Open book</button></td>
  </tr>;
}
function SummaryTotal({ rows }: { rows: LedgerReportSummary[] }) {
  const t = summarizeCashLedgers(rows);
  return <tr data-tone="total" className="border-t-2 bg-slate-100 font-semibold"><td className="px-3 py-2">Total</td><td className="px-3 py-2 text-right tabular-nums">{balanceOf(t.opening)}</td><td className="px-3 py-2 text-right tabular-nums text-emerald-700">{fmtMinor(t.receipts)}</td><td className="px-3 py-2 text-right tabular-nums text-rose-700">{fmtMinor(t.payments)}</td><td className="px-3 py-2 text-right tabular-nums">{balanceOf(t.closing)}</td><td /> </tr>;
}
