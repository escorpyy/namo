import { useCallback, useEffect, useMemo, useState, type MutableRefObject } from "react";
import { Download, RefreshCw } from "lucide-react";
import { stockApi, type StockAgingResult } from "../../api";
import { DocHeader, groupIN } from "../../components/purchase/Bits";
import { adToBs } from "../../lib/nepaliDate";
import { readStored, store } from "../../lib/purchaseRegisterSetups";
import type { StatusInfo } from "../../types";

// STOCK AGING: the stock on hand on a date, by product, in age slabs (days since it was received; the oldest stock is taken as sold first).
// Quantity and value add up to Stock Valuation for the same date. Read-only.
const DEFAULT_SLABS = "30,60,90,180";
const SLAB_STORE = "namo.stockAging.slabs";
const HINTS = ["As on: age the stock as on that day", "Slabs: days, like 30,60,90,180, then Refresh"];
const csvCell = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
const qty = (v: string | number) => groupIN(String(Number(v)));
const money = (v: string | number) => groupIN(Number(v).toFixed(2));
const add = (xs: number[]) => Math.round(xs.reduce((a, x) => a + Math.round(x * 100), 0)) / 100;

export default function StockAgingScreen(p: {
  companyId: number; branchId: number; branchName: string; fyCode: string; calendar: "BS" | "AD"; setStatus: (s: StatusInfo) => void; dirtyRef: MutableRefObject<boolean>;
}) {
  const [asOf, setAsOf] = useState(() => new Date().toISOString().slice(0, 10));
  const [draft, setDraft] = useState(() => readStored<string>(SLAB_STORE, DEFAULT_SLABS));
  const [slabs, setSlabs] = useState(draft);
  const [show, setShow] = useState<"qty" | "value">("qty");
  const [group, setGroup] = useState("");
  const [search, setSearch] = useState("");
  const [data, setData] = useState<StockAgingResult | null>(null);
  const [err, setErr] = useState("");
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(asOf);

  const load = useCallback(() => {
    if (!valid) return;
    setErr(""); setData(null);
    stockApi.aging({ companyId: p.companyId, branchId: p.branchId, asOf, buckets: slabs }).then((r) => { setData(r); store(SLAB_STORE, slabs); }).catch((e) => setErr(e.message ?? "Could not load the report."));
  }, [p.companyId, p.branchId, asOf, slabs, valid]);
  useEffect(load, [load]);
  useEffect(() => { p.dirtyRef.current = false; }, [p.dirtyRef]);

  const groups = useMemo(() => [...new Set((data?.rows ?? []).map((r) => r.group))].sort((a, b) => a.localeCompare(b)), [data]);
  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (data?.rows ?? []).filter((r) => (!group || r.group === group) && (!needle || `${r.code} ${r.description}`.toLowerCase().includes(needle)));
  }, [data, group, search]);
  const slabCount = data?.buckets.length ?? 0;
  const oneUnit = new Set(rows.map((r) => r.unit)).size <= 1;
  const valueTotals = Array.from({ length: slabCount }, (_, i) => add(rows.map((r) => Number(r.bucketValue[i]))));
  const qtyTotals = Array.from({ length: slabCount }, (_, i) => rows.reduce((a, r) => a + Math.round(Number(r.bucketQty[i]) * 1e6), 0) / 1e6);
  const warn = rows.some((r) => r.missingCost || r.negative);
  const day = (d: string | null) => (!d ? "—" : p.calendar === "BS" ? adToBs(d) ?? d : d);

  useEffect(() => p.setStatus({ mode: "view", count: data?.rows.length ?? 0, shown: rows.length, message: err || (data ? "Ready" : "Loading…"), kind: err ? "err" : "info", hints: HINTS }), [data, rows.length, err]); // eslint-disable-line react-hooks/exhaustive-deps

  const exportCsv = () => {
    if (!data) return;
    const head = ["Code", "Product", "Group", "Unit", "Qty", "Value", "Oldest receipt", "Oldest age (days)", ...data.buckets.flatMap((b) => [`${b} days qty`, `${b} days value`])].map(csvCell).join(",");
    const body = rows.map((r) => [r.code, r.description, r.group, r.unit, r.qty, r.value, r.oldestDate ?? "", r.oldestDays ?? "", ...r.bucketQty.flatMap((x, i) => [x, r.bucketValue[i]])].map(csvCell).join(","));
    const blob = new Blob(["\ufeff" + [head, ...body].join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = `stock-aging-${asOf}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const th = "px-3 py-2 text-right text-[12px] font-semibold text-slate-600";
  const seg = (on: boolean) => `px-3 py-1 text-[12px] ${on ? "bg-blue-700 font-semibold text-white" : "bg-white text-slate-700 hover:bg-slate-100"}`;
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <DocHeader title="Stock Aging" branchName={p.branchName} fyCode={p.fyCode} />
      <div className="flex shrink-0 flex-wrap items-end gap-x-4 gap-y-2 border-b border-slate-200 bg-slate-50 px-5 py-2.5">
        <label className="text-[12px] font-medium text-slate-600">As on (AD)
          <input value={asOf} onChange={(e) => setAsOf(e.target.value)} placeholder="YYYY-MM-DD" aria-invalid={!valid}
            className={`ml-2 w-[120px] border px-2 py-1 text-[13px] tabular-nums ${valid ? "border-slate-300" : "border-rose-400 bg-rose-50"}`} />
          {valid && p.calendar === "BS" && <span className="ml-2 text-slate-500">{adToBs(asOf)}</span>}
        </label>
        <label className="text-[12px] font-medium text-slate-600">Slabs (days)
          <input value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") setSlabs(draft); }} aria-label="Age slabs in days"
            className="ml-2 w-[150px] border border-slate-300 px-2 py-1 text-[13px] tabular-nums" />
        </label>
        <span role="group" aria-label="Show" className="inline-flex overflow-hidden rounded border border-slate-300">
          <button type="button" aria-pressed={show === "qty"} className={seg(show === "qty")} onClick={() => setShow("qty")}>Quantity</button>
          <button type="button" aria-pressed={show === "value"} className={seg(show === "value")} onClick={() => setShow("value")}>Value</button>
        </span>
        <label className="text-[12px] font-medium text-slate-600">Group
          <select value={group} onChange={(e) => setGroup(e.target.value)} className="input ml-2 h-8 text-[12px]"><option value="">All</option>{groups.map((g) => <option key={g} value={g}>{g}</option>)}</select>
        </label>
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search product" aria-label="Search product" className="input h-8 w-44 text-[12px]" />
        <button type="button" className="btn" onClick={() => { setSlabs(draft); if (draft === slabs) load(); }}><RefreshCw size={13} /> Refresh</button>
        {data && <button type="button" className="btn" onClick={exportCsv}><Download size={13} /> CSV</button>}
        <span className="text-[12px] text-slate-500">Age = days since receipt; the oldest stock is taken as sold first. Total value matches Stock Valuation.</span>
      </div>
      <div className="lg-scroll min-h-0 flex-1 overflow-auto px-5 py-3">
        {err ? <p role="alert" className="text-rose-700">{err}</p> : !data ? <p className="text-slate-500">Loading…</p> : data.rows.length === 0
          ? <p className="text-slate-500">No stock on hand as on this date.</p>
          : (
            <>
              {warn && <p role="status" className="mb-2 border border-amber-300 bg-amber-50 px-2 py-1 text-[12px] text-amber-800">Some products have a negative balance or a receipt with no cost (marked “?”); their ageing or value may be off.</p>}
              <table className="rpt w-full min-w-[860px] border-collapse text-[13px]">
                <thead className="sticky top-0 bg-white">
                  <tr className="border-b border-slate-300">
                    <th className="px-3 py-2 text-left text-[12px] font-semibold text-slate-600">Product</th>
                    <th className={th}>Qty</th><th className={th}>Value</th><th className={th}>Oldest</th>
                    {data.buckets.map((b) => <th key={b} className={th}>{b} days</th>)}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.productId} className="border-b border-slate-100 hover:bg-slate-50">
                      <td className="px-3 py-2">{r.description}<span className="ml-2 text-[11px] text-slate-400">{r.code}</span>{(r.missingCost || r.negative) && <span title={r.negative ? "Negative balance" : "A receipt has no cost"} className="ml-1 text-amber-700">?</span>}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{qty(r.qty)} <span className="text-slate-400">{r.unit}</span></td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.value)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-600">{day(r.oldestDate)}{r.oldestDays !== null && <span className="ml-1 text-slate-400">· {r.oldestDays}d</span>}</td>
                      {(show === "qty" ? r.bucketQty : r.bucketValue).map((x, i) => <td key={i} className="px-3 py-2 text-right tabular-nums">{Number(x) === 0 ? <span className="text-slate-300">–</span> : show === "qty" ? qty(x) : money(x)}</td>)}
                    </tr>
                  ))}
                  {!rows.length && <tr><td colSpan={4 + slabCount} className="px-3 py-6 text-center text-slate-500">Nothing matches.</td></tr>}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-300 font-semibold">
                    <td className="px-3 py-2">Total</td><td className="px-3 py-2" />
                    <td className="px-3 py-2 text-right tabular-nums">{money(add(rows.map((r) => Number(r.value))))}</td><td />
                    {(show === "value" ? valueTotals : qtyTotals).map((x, i) => <td key={i} className="px-3 py-2 text-right tabular-nums">{show === "qty" && !oneUnit ? "—" : show === "qty" ? qty(x) : money(x)}</td>)}
                  </tr>
                </tfoot>
              </table>
            </>
          )}
      </div>
    </section>
  );
}
