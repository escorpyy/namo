import { Fragment, useCallback, useEffect, useState, type MutableRefObject } from "react";
import { cashBankApi, type OutstandingReport, type SettleKind } from "../../api";
import { DocHeader, groupIN } from "../../components/purchase/Bits";
import { adToBs } from "../../lib/nepaliDate";
import type { StatusInfo } from "../../types";
import { useScreenRefresh } from "../../shell/useScreenRefresh";

// Bill-wise outstanding: every unpaid invoice / bill under its customer / vendor, with how many days it has been outstanding.
// Read-only; nothing here changes data.
const HINTS = ["Outstanding days are counted from the bill date", "As on date: report days as on that day"];
const n = (v: string) => (Number(v) === 0 ? <span className="text-slate-300">–</span> : groupIN(v));

export default function OutstandingScreen(p: {
  companyId: number; branchId: number; branchName: string; fyCode: string; calendar: "BS" | "AD"; setStatus: (s: StatusInfo) => void; dirtyRef: MutableRefObject<boolean>;
}) {
  const [kind, setKind] = useState<SettleKind>("SALES_INVOICE");
  const [oneBranch, setOneBranch] = useState(false);
  const branchId = oneBranch ? p.branchId : undefined;
  const [asOf, setAsOf] = useState(() => new Date().toISOString().slice(0, 10));
  const [data, setData] = useState<OutstandingReport | null>(null);
  const [err, setErr] = useState("");
  const sales = kind === "SALES_INVOICE";
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(asOf);

  const load = useCallback(() => {
    if (!valid) return;
    setErr(""); setData(null);
    cashBankApi.outstanding({ companyId: p.companyId, kind, asOf, branchId }).then(setData).catch((e) => setErr(e.message ?? "Could not load the report."));
  }, [p.companyId, kind, asOf, valid, branchId]);
  useEffect(load, [load]);
  useEffect(() => { p.dirtyRef.current = false; }, [p.dirtyRef]);
  useEffect(() => p.setStatus({ mode: "view", count: data?.totals.bills ?? 0, shown: data?.totals.bills ?? 0, message: err || (data ? "Ready" : "Loading…"), kind: err ? "err" : "info", hints: HINTS }), [data, err, p.setStatus]);

  const date = (v: string) => (p.calendar === "BS" ? adToBs(v) ?? v : v);
  const th = "px-3 py-2 text-right text-[12px] font-semibold text-slate-600";
  const thl = "px-3 py-2 text-left text-[12px] font-semibold text-slate-600";
  const td = "px-3 py-1.5 text-right tabular-nums";

  useScreenRefresh(load);
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <DocHeader title={sales ? "Customer bill-wise outstanding" : "Vendor bill-wise outstanding"} branchName={p.branchName} fyCode={p.fyCode} />
      <div className="flex shrink-0 flex-wrap items-end gap-x-4 gap-y-2 border-b border-slate-200 bg-slate-50 px-5 py-2.5">
        <div role="tablist" aria-label="Report for" className="flex">
          {([["SALES_INVOICE", "Customers"], ["PURCHASE_BILL", "Vendors"]] as const).map(([k, label]) => (
            <button key={k} role="tab" aria-selected={kind === k} onClick={() => setKind(k)} className={`btn ${kind === k ? "btn-primary" : ""}`}>{label}</button>
          ))}
        </div>
        <label className="text-[12px] text-slate-600"><input type="checkbox" className="mr-1" checked={oneBranch} onChange={(e) => setOneBranch(e.target.checked)} />This branch only</label>
        <label className="text-[12px] font-medium text-slate-600">As on date (AD)
          <input value={asOf} onChange={(e) => setAsOf(e.target.value)} placeholder="YYYY-MM-DD" aria-invalid={!valid}
            className={`ml-2 w-[120px] border px-2 py-1 text-[13px] tabular-nums ${valid ? "border-slate-300" : "border-rose-400 bg-rose-50"}`} />
          {valid && p.calendar === "BS" && <span className="ml-2 text-slate-500">{adToBs(asOf)}</span>}
        </label>
        <span className="text-[12px] text-slate-500">Outstanding days are counted from the bill date. Payments received / made are counted as of today.</span>
      </div>
      <div className="lg-scroll min-h-0 flex-1 overflow-auto px-5 py-3">
        {err ? <p role="alert" className="text-rose-700">{err}</p> : !data ? <p className="text-slate-500">Loading…</p> : data.parties.length === 0
          ? <p className="text-slate-500">Nothing is outstanding. {sales ? "Every posted invoice is settled." : "Every posted bill is settled."}</p>
          : (
            <table className="rpt w-full min-w-[860px] border-collapse text-[13px]">
              <thead className="sticky top-0 bg-white">
                <tr className="border-b border-slate-300">
                  <th className={thl}>{sales ? "Invoice" : "Bill"}</th><th className={thl}>Date</th><th className={thl}>Due</th>
                  <th className={th}>Total</th><th className={th}>Settled</th><th className={th}>Outstanding</th>
                  <th className={th}>Outstanding days</th><th className={th}>Overdue days</th>
                </tr>
              </thead>
              <tbody>
                {data.parties.map((r) => (
                  <Fragment key={r.generalLedgerId}>
                    <tr data-tone="g1" className="border-b border-slate-200 bg-slate-50"><td colSpan={8} className="px-3 py-2 font-semibold">{r.name}</td></tr>
                    {r.bills.map((b) => (
                      <tr key={`${b.kind}:${b.id}`} className="border-b border-slate-100">
                        <td className="px-3 py-1.5 font-mono font-semibold text-cobalt-800">{b.number}{b.kind === "OPENING_BILL" && <span className="ml-1 font-sans font-normal text-slate-500">(opening)</span>}</td>
                        <td className="px-3 py-1.5 tabular-nums">{date(b.date)}</td><td className="px-3 py-1.5 tabular-nums">{b.dueDate ? date(b.dueDate) : "—"}</td>
                        <td className={td}>{groupIN(b.total)}</td><td className={td}>{n(b.settled)}</td><td className={`${td} font-medium`}>{groupIN(b.outstanding)}</td>
                        <td className={td}>{b.days}</td><td className={`${td} ${b.overdueDays ? "text-rose-700" : ""}`}>{b.overdueDays || "–"}</td>
                      </tr>
                    ))}
                    <tr data-tone="sub" className="border-b border-slate-300">
                      <td colSpan={5} className="px-3 py-1.5 text-right text-slate-600">
                        {Number(r.advance) !== 0 && <>Advance <span className="tabular-nums text-emerald-700">{groupIN(r.advance)}</span> · Net <span className="tabular-nums">{groupIN(r.net)}</span> · </>}Party total
                      </td>
                      <td className={`${td} font-semibold`}>{groupIN(r.total)}</td><td colSpan={2} />
                    </tr>
                  </Fragment>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-400 font-semibold">
                  <td colSpan={5} className="px-3 py-2 text-right">Grand total ({data.totals.bills} {sales ? "invoices" : "bills"}) · Advance {groupIN(data.totals.advance)} · Net {groupIN(data.totals.net)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{groupIN(data.totals.total)}</td><td colSpan={2} />
                </tr>
              </tfoot>
            </table>
          )}
      </div>
    </section>
  );
}
