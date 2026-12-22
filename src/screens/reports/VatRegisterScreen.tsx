import { useCallback, useEffect, useMemo, useState, type MutableRefObject } from "react";
import { Download, Printer, RefreshCw } from "lucide-react";
import { vatApi } from "../../api";
import { DocHeader, groupIN } from "../../components/purchase/Bits";
import { VAT_BOOKS, VAT_LAYOUTS, columnsOf, type VatAmount, type VatBook, type VatRegisterReport } from "../../../shared/vatRegister";
import { bsDot, vatPeriods } from "../../lib/vatPeriod";
import { registerSheet, taxpayerLine } from "../../lib/vatExport";
import { buildXlsx } from "../../lib/xlsx";
import type { StatusInfo } from "../../types";

// VAT registers (sales, purchase and their returns) for one tax period, laid out like the IRD books, with Excel export. Read-only.
const HINTS = ["Choose the tax period; Excel downloads all four books", "VAT is filed per PAN, so all branches are included unless you choose this one"];
const money = (v: string) => (Number(v) === 0 ? "" : Number(v) < 0 ? `-${groupIN(v.slice(1))}` : groupIN(v));

function download(name: string, bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function VatRegisterScreen(p: {
  companyId: number; branchId: number; branchName: string; fyCode: string; fyStart: string; fyEnd: string; setStatus: (s: StatusInfo) => void; dirtyRef: MutableRefObject<boolean>;
}) {
  const periods = useMemo(() => vatPeriods(p.fyStart, p.fyEnd), [p.fyStart, p.fyEnd]);
  const [periodKey, setPeriodKey] = useState(() => {
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kathmandu" });
    return (periods.find((x) => x.key !== "year" && x.from <= today && today <= x.to) ?? periods[0])?.key ?? "";
  });
  const period = periods.find((x) => x.key === periodKey);
  const [book, setBook] = useState<VatBook | "summary">("sales");
  const [thisBranch, setThisBranch] = useState(false);
  const [report, setReport] = useState<VatRegisterReport | null>(null);
  const [err, setErr] = useState("");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!period) return;
    let stale = false;
    setReport(null); setErr("");
    vatApi.registers({ companyId: p.companyId, branchId: thisBranch ? p.branchId : undefined, from: period.from, to: period.to })
      .then((r) => { if (!stale) setReport(r); })
      .catch((e) => { if (!stale) setErr(e.message ?? "Could not load the registers."); });
    return () => { stale = true; };
  }, [p.companyId, p.branchId, thisBranch, period?.from, period?.to, tick]);
  useEffect(() => { p.dirtyRef.current = false; }, [p.dirtyRef]);
  const data = report && book !== "summary" ? report.books[book] : null;
  useEffect(() => p.setStatus({ mode: "view", count: data?.rows.length ?? 0, shown: data?.rows.length ?? 0, message: err || (report ? "Ready" : "Loading…"), kind: err ? "err" : "info", hints: HINTS }), [report, data, err, p.setStatus]);

  const exportBooks = useCallback((books: VatBook[]) => {
    if (!report || !period) return;
    const label = books.length === 1 ? VAT_LAYOUTS[books[0]].sheet : "VAT registers";
    download(`${label} ${period.label}.xlsx`.replace(/[\\/:*?"<>|]/g, "-"), buildXlsx(books.map((b) => registerSheet(report, b, period))));
  }, [report, period]);

  const print = () => {
    document.body.classList.add("printing-fs");
    window.addEventListener("afterprint", () => document.body.classList.remove("printing-fs"), { once: true });
    window.print();
  };

  const th = "border border-slate-300 bg-slate-100 px-2 py-1 text-center align-middle text-[11.5px] font-semibold text-slate-700";
  const td = "border border-slate-200 px-2 py-1 align-top";

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <DocHeader title="VAT registers" branchName={thisBranch ? p.branchName : "All branches"} fyCode={p.fyCode} />
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-slate-200 bg-slate-50 px-5 py-2.5">
        <div role="tablist" aria-label="Register" className="flex">
          {[...VAT_BOOKS, "summary" as const].map((b) => (
            <button key={b} role="tab" aria-selected={book === b} onClick={() => setBook(b)} className={`btn ${book === b ? "btn-primary" : ""}`}>{b === "summary" ? "VAT summary" : VAT_LAYOUTS[b].sheet}</button>
          ))}
        </div>
        <label className="text-[12px] font-medium text-slate-600">Tax period
          <select className="input ml-2 h-8 w-44" value={periodKey} onChange={(e) => setPeriodKey(e.target.value)}>
            {periods.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1.5 text-[12px] text-slate-600"><input type="checkbox" checked={thisBranch} onChange={(e) => setThisBranch(e.target.checked)} /> Only {p.branchName}</label>
        <div className="ml-auto flex gap-2">
          <button type="button" className="btn" onClick={() => setTick((t) => t + 1)}><RefreshCw size={13} /> Refresh</button>
          {book !== "summary" && <button type="button" className="btn" disabled={!report} onClick={() => exportBooks([book])}><Download size={13} /> This register</button>}
          <button type="button" className="btn btn-primary" disabled={!report} onClick={() => exportBooks(VAT_BOOKS)}><Download size={13} /> Excel (all four)</button>
          <button type="button" className="btn" disabled={!report} onClick={print}><Printer size={13} /> Print</button>
        </div>
      </div>
      {data && data.warnings.length > 0 && (
        <details open className="mx-5 mt-3 max-h-28 shrink-0 overflow-auto rounded border border-amber-300 bg-amber-50 px-3 py-2 text-[12px] text-amber-900">
          <summary className="cursor-pointer font-medium">Check before filing ({data.warnings.length})</summary>
          <ul className="mt-1 list-disc pl-5">{data.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
        </details>
      )}
      <div className="lg-scroll min-h-0 flex-1 overflow-auto px-5 py-3">
        {!period ? <p className="text-rose-700">This fiscal year's dates are outside the supported Nepali calendar.</p>
          : err ? <p role="alert" className="text-rose-700">{err}</p> : !report ? <p className="text-slate-500">Loading…</p>
          : book === "summary" ? (
            <table className="rpt fs-print w-full max-w-xl border-collapse text-[13px]">
              <caption className="pb-2 text-left font-semibold text-slate-800">VAT summary · {report.company.name} · {period.label}</caption>
              <tbody>
                {([["VAT on sales", report.summary.salesTax], ["Less: VAT on sales returns", report.summary.salesReturnTax], ["VAT on purchases and imports", report.summary.purchaseTax], ["Less: VAT on purchase returns", report.summary.purchaseReturnTax]] as const).map(([l, v]) => (
                  <tr key={l}><td className={td}>{l}</td><td className={`${td} text-right tabular-nums`}>{money(v) || "0.00"}</td></tr>
                ))}
                <tr data-tone="total" className="font-semibold"><td className={th.replace("text-center", "text-left")}>{Number(report.summary.netPayable) < 0 ? "Net VAT credit (input exceeds output)" : "Net VAT payable"}</td><td className={`${th.replace("text-center", "text-right")} tabular-nums`}>{money(report.summary.netPayable.replace("-", "")) || "0.00"}</td></tr>
              </tbody>
            </table>
          ) : (
            <div className="fs-print min-w-max">
              <div className="pb-2 text-center">
                <h2 className="text-base font-bold text-slate-900">{VAT_LAYOUTS[book].title}</h2>
                <p className="text-[12px] text-slate-600">{VAT_LAYOUTS[book].rule}</p>
                <p className="mt-1 whitespace-pre-wrap text-left text-[12px] font-medium text-slate-700">{taxpayerLine(report, period)}</p>
              </div>
              <table className="rpt border-collapse text-[12.5px]">
                <thead>
                  <tr>{VAT_LAYOUTS[book].groups.map((g, i) => g.label ? <th key={i} className={th} colSpan={g.columns.length}>{g.label}</th> : <th key={i} className={`${th} max-w-40`} rowSpan={2}>{g.columns[0].label}</th>)}</tr>
                  <tr>{VAT_LAYOUTS[book].groups.filter((g) => g.label).flatMap((g) => g.columns).map((c) => <th key={c.key} className={`${th} max-w-40`}>{c.label}</th>)}</tr>
                </thead>
                <tbody>
                  {data!.rows.map((r, i) => (
                    <tr key={i}>{columnsOf(book).map((c) => <td key={c.key} className={`${td} ${c.kind === "money" || c.kind === "qty" ? "text-right tabular-nums" : ""}`}>{c.kind === "money" ? money(r[c.key]) : c.kind === "date" ? bsDot(r[c.key]) : r[c.key]}</td>)}</tr>
                  ))}
                  {data!.rows.length === 0 && <tr><td className={`${td} py-6 text-center text-slate-500`} colSpan={columnsOf(book).length}>Nothing posted in this tax period.</td></tr>}
                </tbody>
                <tfoot>
                  <tr className="font-semibold">{columnsOf(book).map((c, i) => <td key={c.key} className={`${td} bg-slate-100 ${c.kind === "money" ? "text-right tabular-nums" : ""}`}>{c.kind === "money" ? money(data!.totals[c.key as VatAmount]) || "0.00" : i === 0 ? "जम्मा" : ""}</td>)}</tr>
                </tfoot>
              </table>
            </div>
          )}
      </div>
    </section>
  );
}
