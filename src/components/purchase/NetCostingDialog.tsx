import { useEffect, useMemo, useRef } from "react";
import { X } from "lucide-react";
import type { PDoc } from "../../api";
import { netCosting, type NetCostTerm } from "../../../shared/net-costing";
import { fmt, toMicro, type Micro } from "../../../shared/purchase-calculation";

// Product-wise net costing of the saved bill (draft or posted): rate after line terms, then after header terms, VAT left out.
// The sums live in shared/net-costing.ts; this is only the view.

const TH = "bg-slate-100 px-2 py-1.5 text-right text-[11.5px] font-semibold text-slate-600";
const TD = "px-2 py-1.5 text-right tabular-nums";
/** 12,34,567.80 style grouping, two decimals minimum, up to four for rates */
const indian = (m: Micro, maxDp: number) => {
  const text = fmt(m, maxDp), neg = text.startsWith("-"), [whole, frac = ""] = (neg ? text.slice(1) : text).split(".");
  const last3 = whole.slice(-3), rest = whole.slice(0, -3);
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${last3}` : last3;
  const decimals = frac.replace(/0+$/, "").padEnd(2, "0");
  return `${neg ? "−" : ""}${grouped}.${decimals}`;
};

export function NetCostingDialog({ doc, onClose }: { doc: PDoc; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { const t = window.setTimeout(() => closeRef.current?.focus(), 40); return () => window.clearTimeout(t); }, []);

  const result = useMemo(() => {
    const lines = doc.lines.map((l) => ({ id: Number(l.id), lineNumber: Number(l.lineNumber), qty: toMicro(l.qty), basicAmount: toMicro(l.basicAmount) }));
    const terms: NetCostTerm[] = (doc.terms ?? []).map((t) => ({
      name: String(t.termName ?? t.termCode ?? ""), lineNumber: t.lineNumber == null ? null : Number(t.lineNumber),
      nature: t.nature === "DEDUCTIVE" ? "DEDUCTIVE" : "ADDITIVE", finalAmount: toMicro(t.finalAmount),
      category: String(t.category ?? "GENERAL"), vatTreatment: String(t.vatTreatment ?? "NONE"),
      allocationBasis: t.allocationBasis === "QUANTITY" ? "QUANTITY" : t.allocationBasis === "VALUE" ? "VALUE" : null,
    }));
    return netCosting(lines, terms);
  }, [doc]);

  const byLine = new Map(doc.lines.map((l) => [Number(l.lineNumber), l]));
  const state = String(doc.state ?? "").toLowerCase();
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/30 p-3" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div data-net-costing-dialog data-purchase-document role="dialog" aria-modal="true" aria-labelledby="net-costing-title"
        className="ledger flex max-h-[92vh] w-[min(1100px,96vw)] flex-col border border-slate-500 bg-white shadow-xl"
        onKeyDown={(e) => {
          if (e.key === "Escape" || (e.altKey && e.shiftKey && e.code === "KeyN")) { e.preventDefault(); e.stopPropagation(); onClose(); return; }
          if (e.key === "Tab") { e.preventDefault(); closeRef.current?.focus(); }
        }}>
        <header className="flex items-center gap-3 border-b border-slate-300 px-4 py-2.5">
          <h2 id="net-costing-title" className="text-[15px] font-semibold text-ink">Bill net cost (before landed costs)</h2>
          <span className="text-[12px] text-slate-500">Bill {String(doc.invoiceNumber)}{state ? ` · ${state}` : ""} · as saved · VAT left out</span>
          <span className="flex-1" />
          <span className="kbd">Alt+Shift+N</span>
          <button ref={closeRef} type="button" className="btn !h-7 !px-2" aria-label="Close" onClick={onClose}><X size={14} /></button>
        </header>
        <div className="lg-scroll min-h-0 overflow-auto p-3">
          <table aria-label="Product-wise net costing" className="xl-table w-full min-w-[900px]">
            <thead>
              <tr>
                <th className={`${TH} !text-left`}>#</th>
                <th className={`${TH} !text-left`}>Product</th>
                <th className={TH}>Qty</th>
                <th className={TH}>Basic rate</th>
                <th className={TH}>Line terms</th>
                <th className={TH}>Rate after line terms</th>
                <th className={TH}>Header terms</th>
                <th className={TH}>Net rate</th>
                <th className={TH}>Net amount</th>
              </tr>
            </thead>
            <tbody>
              {result.rows.map((r) => {
                const l = byLine.get(r.lineNumber);
                return (
                  <tr key={r.id}>
                    <td className="px-2 py-1.5 text-left tabular-nums text-slate-500">{r.lineNumber}</td>
                    <td className="px-2 py-1.5 text-left">
                      <span className="font-mono text-[12px] text-slate-500">{String(l?.productCode ?? "")}</span> <span className="text-ink">{String(l?.productDescription ?? "")}</span>
                    </td>
                    <td className={TD}>{indian(r.qty, 4)} <span className="text-[11px] text-slate-500">{String(l?.unitCode ?? "")}</span></td>
                    <td className={TD}>{indian(r.basicRate, 4)}</td>
                    <td className={TD}>{indian(r.lineTerms, 2)}</td>
                    <td className={`${TD} font-semibold`}>{indian(r.rateAfterLineTerms, 4)}</td>
                    <td className={TD}>{indian(r.headerTerms, 2)}</td>
                    <td className={`${TD} font-semibold text-ink`} data-net-rate>{indian(r.netRate, 4)}</td>
                    <td className={TD}>{indian(r.netAmount, 2)}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-slate-50 font-semibold">
                <td className="px-2 py-2" colSpan={4}>Total</td>
                <td className={TD}>{indian(result.totals.lineTerms, 2)}</td>
                <td className={TD}>{indian(result.totals.afterLineTerms, 2)}</td>
                <td className={TD}>{indian(result.totals.headerTerms, 2)}</td>
                <td />
                <td className={TD}>{indian(result.totals.netAmount, 2)}</td>
              </tr>
            </tfoot>
          </table>
          <div className="mt-3 space-y-1 text-[12px] text-slate-600">
            <p>Net rate = (basic + line terms + this line&apos;s share of the header terms) ÷ quantity. A header term is shared by quantity when the term is set that way, otherwise by each line&apos;s value after line terms. Landed cost (freight and duty bills, import assessments) is not included.</p>
            {result.excluded.length > 0 && <p>Left out: {result.excluded.map((x) => `${x.name} ${indian(x.signed, 2)}`).join(" · ")}.</p>}
            {result.unallocated !== 0n && <p className="font-semibold text-rose-700">{indian(result.unallocated, 2)} of header terms could not be shared because every line has zero quantity and value.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
