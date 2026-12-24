import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { Check, CheckCheck, Printer, RefreshCw, Save, Scale, Wallet } from "lucide-react";
import { bankReconciliationApi, type BankReconciliationData, type BankReconciliationTransaction, type BankReconciliationWrite } from "../../api";
import { DateInput } from "../../components/DateInput";
import { adToBs, isValidAd } from "../../lib/nepaliDate";
import { isStatementAmount, statementAmountText } from "../../lib/bankReconciliation";
import { fmtMinor, minor, todayLocal } from "../../lib/ledgerReportLayout";
import type { StatusInfo } from "../../types";
import { useScreenRefresh } from "../../shell/useScreenRefresh";

type Props = {
  companyName: string; companyId: number; branchId: number; branchName: string; fyCode: string; fyStart: string; fyEnd: string;
  userId: number; calendar: "BS" | "AD"; setStatus: (s: StatusInfo) => void; dirtyRef: MutableRefObject<boolean>;
};

const initialDate = (start: string, end: string) => {
  const today = todayLocal();
  return today >= start && today <= end ? today : end || start;
};
const dateLabel = (value: string, calendar: "BS" | "AD") => calendar === "BS" ? (adToBs(value) ?? value).replace(/-/g, ".") : value;
const selectedAmount = (rows: BankReconciliationTransaction[]) => rows.reduce((sum, row) => sum + minor(row.debit) - minor(row.credit), 0n);

export default function BankReconciliationScreen(p: Props) {
  const [statementDate, setStatementDate] = useState(() => initialDate(p.fyStart, p.fyEnd));
  const [ledgerId, setLedgerId] = useState("");
  const [statementEndingBalance, setStatementEndingBalance] = useState("");
  const [data, setData] = useState<BankReconciliationData | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<BankReconciliationWrite | null>(null);
  const requestId = useRef(0);
  const ledger = data?.ledgers.find((item) => String(item.id) === ledgerId) ?? null;
  const dateError = !statementDate || statementDate.startsWith("?") || !isValidAd(statementDate)
    ? "Enter a valid statement date."
    : statementDate < p.fyStart || statementDate > p.fyEnd
      ? `Choose a date within fiscal year ${p.fyCode} (${p.fyStart} to ${p.fyEnd}).`
      : "";
  const amountError = statementEndingBalance !== "" && !isStatementAmount(statementEndingBalance)
    ? "Enter an amount with up to two decimal places; a minus sign is allowed for an overdraft."
    : "";
  const amountReady = statementEndingBalance !== "" && isStatementAmount(statementEndingBalance);

  const load = useCallback(async (date: string, selectedLedgerId: string, quiet = false) => {
    if (!date || date.startsWith("?") || !isValidAd(date) || date < p.fyStart || date > p.fyEnd) return;
    const current = ++requestId.current;
    if (!quiet) setLoading(true);
    setError("");
    try {
      const result = await bankReconciliationApi.get({
        companyId: p.companyId, branchId: p.branchId, fiscalYear: p.fyCode, statementDate: date,
        generalLedgerId: selectedLedgerId ? Number(selectedLedgerId) : "",
      });
      if (current !== requestId.current) return;
      setData(result);
      if (!selectedLedgerId && result.ledgers[0]) {
        setLedgerId(String(result.ledgers[0].id));
        setStatementEndingBalance("");
        setSaved(null);
      } else if (selectedLedgerId) {
        const currentStatement = result.currentStatement;
        setStatementEndingBalance(currentStatement ? statementAmountText(minor(currentStatement.statementEndingBalance)) : "");
        setSaved(null);
        p.dirtyRef.current = false;
      }
    } catch (e) {
      if (current === requestId.current) setError((e as Error).message || "Could not load bank reconciliation.");
    } finally {
      if (current === requestId.current && !quiet) setLoading(false);
    }
  }, [p.companyId, p.branchId, p.fyCode, p.fyStart, p.fyEnd, p.dirtyRef]);

  useEffect(() => { p.dirtyRef.current = false; }, [p.dirtyRef]);
  useEffect(() => {
    if (!dateError) void load(statementDate, ledgerId);
  // dateError represents the selected date and fiscal-year range.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statementDate, ledgerId, p.companyId, p.branchId, p.fyCode]);
  useEffect(() => () => { requestId.current += 1; }, []);

  const transactions = data?.transactions ?? [];
  const selectedCount = transactions.filter((row) => row.selected).length;
  const selectedNet = useMemo(() => selectedAmount(transactions.filter((row) => row.selected)), [transactions]);
  const beginning = minor(data?.beginningBalance ?? "0");
  const adjusted = beginning + selectedNet;
  const difference = amountReady ? minor(statementEndingBalance) - adjusted : null;
  const currentStatus = saved?.status ?? data?.currentStatement?.status ?? null;
  const proposedStatus = difference === 0n ? "RECONCILED" : "IN_PROGRESS";

  useEffect(() => {
    p.setStatus({ mode: "view", count: transactions.length, shown: selectedCount,
      message: error || (loading ? "Loading bank reconciliation…" : data ? "Bank reconciliation ready" : "Choose a bank ledger"),
      kind: error ? "err" : "info", hints: ["Match statement lines to posted ledger entries", "Balances use exact paisa arithmetic", "Save permits an in-progress difference"] });
  }, [p.setStatus, transactions.length, selectedCount, error, loading, data]);

  const markDirty = () => { p.dirtyRef.current = true; setSaved(null); };
  const toggleRow = (index: number) => {
    markDirty();
    setData((old) => old ? ({ ...old, transactions: old.transactions.map((row, i) => i === index ? { ...row, selected: !row.selected } : row) }) : old);
  };
  const setAll = (selected: boolean) => {
    markDirty();
    setData((old) => old ? ({ ...old, transactions: old.transactions.map((row) => ({ ...row, selected })) }) : old);
  };
  const setDate = (value: string) => {
    setStatementDate(value); setData(null); setStatementEndingBalance(""); setError(""); setSaved(null); p.dirtyRef.current = false;
  };
  const chooseLedger = (value: string) => {
    setLedgerId(value); setData(null); setStatementEndingBalance(""); setSaved(null); setError(""); p.dirtyRef.current = false;
  };
  const updateAmount = (value: string) => {
    setStatementEndingBalance(value); setSaved(null); p.dirtyRef.current = true;
  };

  const save = async () => {
    if (!ledger || dateError || !amountReady || amountError || error || loading || saving) return;
    setSaving(true); setError("");
    try {
      const result = await bankReconciliationApi.save({
        companyId: p.companyId, branchId: p.branchId, fiscalYear: p.fyCode, generalLedgerId: ledger.id,
        statementDate, statementEndingBalance: statementAmountText(minor(statementEndingBalance)), userId: p.userId,
        items: transactions.filter((row) => row.selected).map(({ sourceType, sourceLineId }) => ({ sourceType, sourceLineId })),
      });
      setSaved(result);
      p.dirtyRef.current = false;
      await load(statementDate, ledgerId, true);
      setSaved(result);
    } catch (e) {
      setError((e as Error).message || "Could not save the reconciliation.");
    } finally { setSaving(false); }
  };
  const print = () => {
    document.body.classList.add("printing-fs");
    window.addEventListener("afterprint", () => document.body.classList.remove("printing-fs"), { once: true });
    window.print();
  };
  const refresh = () => void load(statementDate, ledgerId);
  const selectedAll = transactions.length > 0 && selectedCount === transactions.length;

  useScreenRefresh(() => { if (!loading && !dateError) refresh(); });
  return <main className="flex-1 min-w-0 flex flex-col bg-slate-50">
    <div className="border-b bg-white px-5 py-3 flex flex-wrap items-center gap-3">
      <div>
        <div className="text-[11px] font-semibold uppercase tracking-wide text-blue-700">Banking · Reconciliation</div>
        <h1 className="text-lg font-semibold text-slate-800">Bank Reconciliation</h1>
        <p className="text-xs text-slate-500">{p.branchName} · {p.fyCode} · Match posted ledger entries to a bank statement</p>
      </div>
      <div className="ml-auto flex flex-wrap items-end gap-2">
        <label className="text-xs text-slate-600">Bank ledger
          <select className="input ml-1 h-8 min-w-52" value={ledgerId} onChange={(e) => chooseLedger(e.target.value)} disabled={loading || !data?.ledgers.length}>
            {data?.ledgers.length ? data.ledgers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>) : <option value="">No bank accounts</option>}
          </select>
        </label>
        <label className="text-xs text-slate-600">Statement date
          <span className="ml-1 inline-block align-middle"><DateInput fieldName="bankReconciliationDate" value={statementDate} onChange={setDate} calendar={p.calendar} hasError={!!dateError} onBlurField={() => undefined} /></span>
        </label>
        {data && <button className="btn h-8" onClick={print}><Printer size={14} /> Print</button>}
      </div>
    </div>
    {(error || dateError || amountError) && <div className="mx-5 mt-3 rounded border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error || dateError || amountError}</div>}
    <div className="p-5 overflow-auto">
      <div className="fs-print mx-auto max-w-[1440px] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
        <div className="border-b bg-gradient-to-r from-slate-900 to-slate-800 px-5 py-4 text-white">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><div className="text-xs font-semibold uppercase tracking-[0.16em] text-blue-200">Statement workspace</div>
              <h2 className="mt-1 text-xl font-semibold">{ledger ? `${ledger.name} reconciliation` : "Reconcile a bank account"}</h2>
              <p className="mt-1 text-xs text-slate-300">{p.companyName} · {p.branchName} · {dateLabel(statementDate, p.calendar)} · FY {p.fyCode}</p>
            </div>
            <div className="flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-semibold">
              <span className={`h-2 w-2 rounded-full ${proposedStatus === "RECONCILED" && amountReady ? "bg-emerald-400" : currentStatus === "IN_PROGRESS" ? "bg-amber-400" : "bg-slate-400"}`} />
              {amountReady ? (proposedStatus === "RECONCILED" ? "Reconciled · balanced" : "Difference to resolve") : currentStatus ? currentStatus.replace("_", " ") : "Not saved"}
            </div>
          </div>
        </div>
        {loading && <div className="border-b bg-blue-50 px-5 py-2 text-xs text-blue-800">Loading ledger entries and statement context…</div>}
        {!loading && data && data.ledgers.length === 0 && <div className="p-10 text-center">
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-blue-50 text-blue-700"><Wallet size={22} /></div>
          <h3 className="mt-3 font-semibold text-slate-800">No bank accounts available</h3>
          <p className="mx-auto mt-1 max-w-lg text-sm text-slate-500">No active general ledger is flagged as a bank account. Set the bank flag in Ledger Master, then return here.</p>
        </div>}
        {data && data.ledgers.length > 0 && <>
          <section className="grid gap-3 border-b bg-slate-50/80 p-4 sm:grid-cols-2 xl:grid-cols-4">
            <SummaryCard label="Previous statement" value={data.previous ? fmtMinor(minor(data.previous.statementBalance)) : "—"} detail={data.previous ? `As of ${dateLabel(data.previous.statementDate, p.calendar)}` : "No prior statement on record"} icon={<CheckCheck size={16} />} />
            <SummaryCard label="Beginning balance" value={fmtMinor(beginning)} detail="Opening point for this reconciliation" icon={<Scale size={16} />} />
            <SummaryCard label="Book balance" value={fmtMinor(minor(data.bookBalance))} detail="Current ledger balance" icon={<Wallet size={16} />} />
            <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-blue-800">Statement ending balance</div>
              <div className="mt-1 flex items-center gap-1.5"><span className="text-sm font-semibold text-blue-900">NPR</span>
                <input aria-label="Statement ending balance" inputMode="decimal" className="w-full border-0 bg-transparent p-0 text-right text-lg font-semibold tabular-nums text-blue-950 outline-none placeholder:text-blue-300" placeholder="0.00" value={statementEndingBalance} onChange={(e) => updateAmount(e.target.value)} />
              </div>
              <div className="mt-1 text-[11px] text-blue-700">Enter the closing balance shown on the statement</div>
            </div>
          </section>
          <section className="grid gap-3 border-b p-4 md:grid-cols-3">
            <div className="rounded-md border bg-white px-3 py-2"><div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Adjusted balance</div><div className="mt-1 text-lg font-semibold tabular-nums text-slate-900">{fmtMinor(adjusted)}</div><div className="mt-1 text-[11px] text-slate-500">Beginning balance + selected debits − selected credits</div></div>
            <div className={`rounded-md border px-3 py-2 ${difference === 0n ? "border-emerald-200 bg-emerald-50" : difference === null ? "bg-slate-50" : "border-amber-200 bg-amber-50"}`}>
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Difference · statement − adjusted</div>
              <div className={`mt-1 text-lg font-semibold tabular-nums ${difference === 0n ? "text-emerald-800" : difference === null ? "text-slate-500" : "text-amber-900"}`}>{difference === null ? "Enter statement balance" : fmtMinor(difference)}</div>
              <div className="mt-1 text-[11px] text-slate-500">{difference === 0n ? "Balances agree — ready to reconcile" : difference === null ? "Live difference appears once entered" : "An in-progress reconciliation can still be saved"}</div>
            </div>
            <div className="flex items-center justify-between rounded-md border bg-white px-3 py-2">
              <div><div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Matched transactions</div><div className="mt-1 text-lg font-semibold tabular-nums text-slate-900">{selectedCount} <span className="text-sm font-normal text-slate-500">/ {transactions.length}</span></div></div>
              <div className="flex gap-2"><button className="btn h-8" onClick={() => setAll(true)} disabled={!transactions.length || selectedAll}>Select all</button><button className="btn h-8" onClick={() => setAll(false)} disabled={!selectedCount}>Clear all</button></div>
            </div>
          </section>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
            <div><h3 className="text-sm font-semibold text-slate-800">Unmatched and matched book entries</h3><p className="text-xs text-slate-500">Select each entry that appears on the bank statement.</p></div>
            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">{transactions.length.toLocaleString()} entries</span>
          </div>
          {transactions.length === 0 ? <div className="p-8 text-center text-sm text-slate-500">No eligible journal or cash/bank entries were returned for this statement date.</div> : <div className="max-h-[58vh] overflow-auto">
            <table className="rpt w-full min-w-[900px] text-sm">
              <thead className="sticky top-0 z-10 bg-slate-700 text-left text-xs text-white"><tr>
                <th className="w-10 px-3 py-2"><input type="checkbox" aria-label="Select all entries" checked={selectedAll} onChange={(e) => setAll(e.target.checked)} /></th>
                <th className="whitespace-nowrap px-3 py-2">Date</th><th className="whitespace-nowrap px-3 py-2">Voucher</th><th className="px-3 py-2">Memo / particulars</th><th className="px-3 py-2">Source</th><th className="px-3 py-2 text-right">Debit</th><th className="px-3 py-2 text-right">Credit</th>
              </tr></thead>
              <tbody>{transactions.map((row, index) => <TransactionRow key={`${row.sourceType}-${row.sourceLineId}`} row={row} calendar={p.calendar} onToggle={() => toggleRow(index)} />)}</tbody>
              <tfoot><tr className="border-t-2 bg-slate-50 font-semibold"><td colSpan={5} className="px-3 py-2 text-slate-700">Selected entries · {selectedCount}</td><td className="px-3 py-2 text-right tabular-nums text-emerald-800">{fmtMinor(transactions.filter((row) => row.selected).reduce((s, row) => s + minor(row.debit), 0n))}</td><td className="px-3 py-2 text-right tabular-nums text-rose-800">{fmtMinor(transactions.filter((row) => row.selected).reduce((s, row) => s + minor(row.credit), 0n))}</td></tr></tfoot>
            </table>
          </div>}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t bg-slate-50 px-4 py-3">
            <div className="text-xs text-slate-500">{currentStatus ? <>Saved status: <span className="font-semibold text-slate-700">{currentStatus.replace("_", " ")}</span>{data.currentStatement?.id ? ` · Reconciliation #${data.currentStatement.id}` : ""}</> : "Not saved yet · selections remain a working draft until saved"}</div>
            <button className="btn btn-primary h-9" onClick={() => void save()} disabled={!ledger || !!dateError || !amountReady || !!amountError || !!error || loading || saving}>
              {saving ? <RefreshCw size={15} className="animate-spin" /> : difference === 0n ? <Check size={15} /> : <Save size={15} />}
              {saving ? "Saving…" : difference === 0n ? "Save as reconciled" : "Save in progress"}
            </button>
          </div>
        </>}
        {!data && !loading && !error && <div className="p-10 text-center text-sm text-slate-500">Choose a statement date to load bank accounts and ledger entries.</div>}
        <div className="border-t px-4 py-2 text-[11px] text-slate-500">Amounts in NPR. The live adjusted balance is calculated from the beginning balance and selected entries using exact two-decimal arithmetic.</div>
      </div>
    </div>
  </main>;
}

function SummaryCard({ label, value, detail, icon }: { label: string; value: string; detail: string; icon: React.ReactNode }) {
  return <div className="rounded-md border bg-white px-3 py-2"><div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-slate-500"><span>{label}</span><span className="text-blue-700">{icon}</span></div><div className="mt-1 text-lg font-semibold tabular-nums text-slate-900">{value}</div><div className="mt-1 text-[11px] text-slate-500">{detail}</div></div>;
}
function TransactionRow({ row, calendar, onToggle }: { row: BankReconciliationTransaction; calendar: "BS" | "AD"; onToggle: () => void }) {
  return <tr aria-selected={row.selected} className={`border-t border-slate-100 hover:bg-blue-50 ${row.selected ? "bg-blue-50/60" : ""}`}>
    <td className="px-3 py-2"><input type="checkbox" aria-label={`Match ${row.voucherNumber}`} checked={row.selected} onChange={onToggle} /></td>
    <td className="whitespace-nowrap px-3 py-2 text-slate-600">{dateLabel(row.date, calendar)}</td>
    <td className="whitespace-nowrap px-3 py-2 font-medium text-slate-800">{row.voucherNumber || "—"}</td>
    <td className="max-w-[34rem] px-3 py-2 text-slate-700">{row.memo || "—"}</td>
    <td className="whitespace-nowrap px-3 py-2"><span className={`rounded px-2 py-0.5 text-[10px] font-semibold ${row.sourceType === "JOURNAL" ? "bg-violet-50 text-violet-700" : "bg-cyan-50 text-cyan-800"}`}>{row.sourceLabel || (row.sourceType === "JOURNAL" ? "Journal" : "Cash / bank")}</span></td>
    <td className="px-3 py-2 text-right tabular-nums text-emerald-700">{minor(row.debit) ? fmtMinor(minor(row.debit)) : "—"}</td>
    <td className="px-3 py-2 text-right tabular-nums text-rose-700">{minor(row.credit) ? fmtMinor(minor(row.credit)) : "—"}</td>
  </tr>;
}
