import { useCallback, useEffect, useState, type FormEvent, type MutableRefObject } from "react";
import { Trash2 } from "lucide-react";
import { cashBankApi, openingBillApi, type CbLedger, type OpeningBillRow, type SettleKind } from "../api";
import { DocHeader, groupIN } from "../components/purchase/Bits";
import { adToBs } from "../lib/nepaliDate";
import type { StatusInfo } from "../types";

// Opening bills: the old unpaid bills behind a customer's / vendor's opening balance. Entering them posts nothing; they show in the
// Outstanding and Ageing reports and can be settled by receipts / payments.
const HINTS = ["Enter the unpaid amount of each old bill", "Dates are AD (YYYY-MM-DD)"];
const EMPTY = { billNumber: "", billDate: "", dueDate: "", amount: "" };

export default function OpeningBillScreen(p: {
  companyId: number; branchId: number; userId: number; branchName: string; fyCode: string; calendar: "BS" | "AD"; setStatus: (s: StatusInfo) => void; dirtyRef: MutableRefObject<boolean>;
}) {
  const [kind, setKind] = useState<SettleKind>("SALES_INVOICE");
  const [ledgers, setLedgers] = useState<CbLedger[]>([]);
  const [glId, setGlId] = useState(0);
  const [data, setData] = useState<{ rows: OpeningBillRow[]; total: string } | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const sales = kind === "SALES_INVOICE";
  const parties = ledgers.filter((l) => l.glType === (sales ? "CUSTOMER" : "VENDOR"));
  const fail = (e: unknown) => setErr((e as Error).message || "Something went wrong.");

  useEffect(() => { cashBankApi.lookups(p.companyId).then((r) => setLedgers(r.ledgers)).catch(fail); }, [p.companyId]);
  const load = useCallback(() => {
    setData(null);
    if (glId) openingBillApi.list({ companyId: p.companyId, kind, generalLedgerId: glId }).then(setData).catch(fail);
  }, [p.companyId, kind, glId]);
  useEffect(() => { setErr(""); load(); }, [load]);
  useEffect(() => { p.dirtyRef.current = Object.values(form).some(Boolean); });
  useEffect(() => p.setStatus({ mode: "view", count: data?.rows.length ?? 0, shown: data?.rows.length ?? 0, message: err || "Ready", kind: err ? "err" : "info", hints: HINTS }), [data, err, p.setStatus]);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr("");
    try {
      await openingBillApi.add({ companyId: p.companyId, branchId: p.branchId, userId: p.userId, kind, generalLedgerId: glId, ...form });
      setForm(EMPTY); load();
    } catch (x) { fail(x); } finally { setBusy(false); }
  };
  const remove = async (r: OpeningBillRow) => {
    if (!window.confirm(`Delete opening bill ${r.number}?`)) return;
    setErr("");
    try { await openingBillApi.remove(r.id, p.companyId, p.userId); load(); } catch (x) { fail(x); }
  };
  const choose = (next: () => void) => { setForm(EMPTY); next(); };
  const date = (v: string) => (p.calendar === "BS" ? adToBs(v) ?? v : v);
  const field = (key: keyof typeof EMPTY, label: string, placeholder: string, width: string) => (
    <label className="text-[12px] font-medium text-slate-600">{label}
      <input value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} placeholder={placeholder} className={`mt-0.5 block border border-slate-300 px-2 py-1 text-[13px] tabular-nums ${width}`} />
    </label>
  );

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <DocHeader title={sales ? "Customer opening bills" : "Vendor opening bills"} branchName={p.branchName} fyCode={p.fyCode} />
      <div className="flex shrink-0 flex-wrap items-end gap-x-4 gap-y-2 border-b border-slate-200 bg-slate-50 px-5 py-2.5">
        <div role="tablist" aria-label="Bills for" className="flex">
          {([["SALES_INVOICE", "Customers"], ["PURCHASE_BILL", "Vendors"]] as const).map(([k, label]) => (
            <button key={k} role="tab" aria-selected={kind === k} onClick={() => choose(() => { setKind(k); setGlId(0); })} className={`btn ${kind === k ? "btn-primary" : ""}`}>{label}</button>
          ))}
        </div>
        <label className="text-[12px] font-medium text-slate-600">{sales ? "Customer" : "Vendor"}
          <select value={glId} onChange={(e) => choose(() => setGlId(Number(e.target.value)))} className="ml-2 min-w-[260px] border border-slate-300 px-2 py-1 text-[13px]">
            <option value={0}>Choose…</option>
            {parties.map((l) => <option key={l.id} value={l.id}>{l.code} {l.name}</option>)}
          </select>
        </label>
        <span className="text-[12px] text-slate-500">Nothing is posted here. Keep the total in line with the ledger's opening balance.</span>
      </div>
      <div className="lg-scroll min-h-0 flex-1 overflow-auto px-5 py-3">
        {err && <p role="alert" className="mb-2 text-rose-700">{err}</p>}
        {!glId ? <p className="text-slate-500">Choose a {sales ? "customer" : "vendor"} to enter its old unpaid bills.</p> : (
          <>
            <form onSubmit={add} className="mb-4 flex flex-wrap items-end gap-3">
              {field("billNumber", "Bill number", "", "w-[150px]")}
              {field("billDate", "Bill date (AD)", "YYYY-MM-DD", "w-[120px]")}
              {field("dueDate", "Due date (optional)", "YYYY-MM-DD", "w-[130px]")}
              {field("amount", "Unpaid amount", "0.00", "w-[130px] text-right")}
              <button type="submit" className="btn btn-primary" disabled={busy || !form.billNumber || !form.billDate || !form.amount}>Add bill</button>
            </form>
            {!data ? <p className="text-slate-500">Loading…</p> : data.rows.length === 0 ? <p className="text-slate-500">No opening bills yet.</p> : (
              <table className="w-full max-w-[760px] border-collapse text-[13px]">
                <thead><tr className="border-b border-slate-300 text-[12px] text-slate-600"><th className="px-3 py-2 text-left">Bill</th><th className="text-left">Date</th><th className="text-left">Due</th><th className="px-3 text-right">Amount</th><th /></tr></thead>
                <tbody>{data.rows.map((r) => (
                  <tr key={r.id} className="border-b border-slate-100">
                    <td className="px-3 py-1.5 font-mono font-semibold">{r.number}</td><td className="tabular-nums">{date(r.date)}</td><td className="tabular-nums">{r.dueDate ? date(r.dueDate) : "—"}</td>
                    <td className="px-3 text-right tabular-nums">{groupIN(r.amount)}</td>
                    <td className="text-right"><button type="button" className="btn" disabled={r.used} title={r.used ? "A voucher settles this bill" : "Delete"} aria-label={`Delete ${r.number}`} onClick={() => remove(r)}><Trash2 size={13} /></button></td>
                  </tr>
                ))}</tbody>
                <tfoot><tr className="border-t-2 border-slate-400 font-semibold"><td colSpan={3} className="px-3 py-2">Total</td><td className="px-3 text-right tabular-nums">{groupIN(data.total)}</td><td /></tr></tfoot>
              </table>
            )}
          </>
        )}
      </div>
    </section>
  );
}
