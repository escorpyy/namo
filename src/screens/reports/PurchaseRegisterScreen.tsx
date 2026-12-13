import { useCallback, useEffect, useMemo, useState, type MutableRefObject } from "react";
import { Download, RefreshCw } from "lucide-react";
import { purchaseApi, type PList } from "../../api";
import { DocHeader, groupIN } from "../../components/purchase/Bits";
import { ReportFilters, emptyReportFilters, type ReportFilterValues, type ReportMasterFilter } from "../../components/reports/ReportFilters";
import type { StatusInfo } from "../../types";
import { adToBs } from "../../lib/nepaliDate";

const PAGE_SIZE = 100;
const PURCHASE_TYPES: Record<string, string> = {
  GOODS_PURCHASE_OTHERS: "Goods · Other", GOODS_PURCHASE_CAPITAL: "Goods · Capital",
  SERVICE_PURCHASE_OTHERS: "Service · Other", SERVICE_PURCHASE_CAPITAL: "Service · Capital",
};
const STATES: Record<string, string> = { DRAFT: "Draft", POSTED: "Posted", REVERSED: "Reversed", REVERSAL: "Reversal", RETURN: "Purchase return" };
const money = (v: string | number | undefined) => groupIN(Number(v || 0).toFixed(2));
const date = (v: string | null | undefined, calendar: "BS" | "AD") => !v ? "—" : calendar === "BS" ? adToBs(v) ?? v : v;
const options = (rows: { id: number; code: string; name: string }[]) => rows.map((r) => ({ value: r.id, label: `${r.code} · ${r.name}` }));

function csvCell(value: unknown) { return `"${String(value ?? "").replace(/"/g, '""')}"`; }
function exportPage(rows: PList["rows"]) {
  const header = ["Invoice No", "Date (AD)", "Vendor", "Sub-ledger", "Vendor Invoice No", "Agent", "Invoice Type", "Purchase Type", "Status", "Basic Amount", "Terms", "Total Amount"];
  const body = rows.map((r) => [r.invoiceNumber, r.invoiceDate, r.vendorName, r.subLedgerName, r.vendorInvoiceNo, r.agentName, r.invoiceType, PURCHASE_TYPES[r.purchaseType] ?? r.purchaseType, STATES[r.state] ?? r.state, r.basicAmount, r.termAmount, r.totalAmount].map(csvCell).join(","));
  const blob = new Blob(["\uFEFF" + [header.map(csvCell).join(","), ...body].join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url; a.download = "purchase-register.csv"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function PurchaseRegisterScreen(p: {
  companyId: number; branchId: number; branchName: string; fyCode: string; fyStart: string; fyEnd: string; calendar: "BS" | "AD";
  setStatus: (s: StatusInfo) => void; dirtyRef: MutableRefObject<boolean>; onOpenSource: (screen: string, id: number) => void;
}) {
  const [lookups, setLookups] = useState<Awaited<ReturnType<typeof purchaseApi.lookups>> | null>(null);
  const [lookupError, setLookupError] = useState("");
  const defaults = useMemo(() => emptyReportFilters(p.fyStart, p.fyEnd), [p.fyStart, p.fyEnd]);
  const [filters, setFilters] = useState<ReportFilterValues>(defaults);
  const [applied, setApplied] = useState<ReportFilterValues>(defaults);
  const [page, setPage] = useState(0);
  const [data, setData] = useState<PList | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    purchaseApi.lookups(p.companyId).then((r) => { if (live) setLookups(r); }).catch((e: Error) => { if (live) setLookupError(e.message || "Could not load purchase masters."); });
    return () => { live = false; };
  }, [p.companyId]);
  useEffect(() => { p.dirtyRef.current = false; }, [p.dirtyRef]);

  const masters = useMemo<ReportMasterFilter[]>(() => {
    if (!lookups) return [];
    return [
      { key: "vendorGLId", label: "Vendor", options: options(lookups.vendors) },
      { key: "subLedgerId", label: "Sub-ledger", options: options(lookups.subLedgers) },
      { key: "agentId", label: "Agent", options: options(lookups.agents) },
      { key: "productId", label: "Product", options: lookups.products.map((r) => ({ value: r.id, label: `${r.code} · ${r.description}` })) },
      { key: "locationId", label: "Location", options: options(lookups.locations) },
      { key: "termId", label: "Purchase term", options: lookups.terms.map((r) => ({ value: r.id, label: `${r.code} · ${r.name}` })) },
      { key: "purchaseType", label: "Purchase type", options: Object.entries(PURCHASE_TYPES).map(([value, label]) => ({ value, label })) },
      { key: "invoiceType", label: "Invoice type", options: [{ value: "LOCAL", label: "Local" }, { value: "IMPORT", label: "Import" }] },
      { key: "status", label: "Status", options: Object.entries(STATES).map(([value, label]) => ({ value, label })) },
    ];
  }, [lookups]);

  const load = useCallback(async () => {
    if (!lookups) return;
    setBusy(true); setError(""); setData(null);
    try {
      const m = applied.masters;
      const result = await purchaseApi.list("bills", {
        companyId: p.companyId, branchId: p.branchId, fiscalYear: "", from: applied.from || undefined, to: applied.to || undefined,
        vendorGLId: m.vendorGLId ? Number(m.vendorGLId) : undefined,
        subLedgerId: m.subLedgerId ? Number(m.subLedgerId) : undefined,
        agentId: m.agentId ? Number(m.agentId) : undefined,
        productId: m.productId ? Number(m.productId) : undefined,
        locationId: m.locationId ? Number(m.locationId) : undefined,
        termId: m.termId ? Number(m.termId) : undefined,
        purchaseType: m.purchaseType || undefined, invoiceType: m.invoiceType || undefined, status: m.status || undefined,
        limit: PAGE_SIZE, offset: page * PAGE_SIZE,
      });
      setData(result);
    } catch (e) { setError((e as Error).message || "Could not load the Purchase Register."); }
    finally { setBusy(false); }
  }, [lookups, applied, page, p.companyId, p.branchId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => p.setStatus({ mode: "view", count: data?.total ?? 0, shown: data?.rows.length ?? 0, message: error || (busy || !data ? "Loading…" : "Ready"), kind: error ? "err" : "info", hints: ["Filter by date and purchase masters, then show the register", "Select a row to open its purchase bill"] }), [data, error, busy, p.setStatus]);

  const apply = () => { setPage(0); setApplied({ ...filters, masters: { ...filters.masters } }); };
  const reset = () => { setFilters(defaults); setPage(0); setApplied(defaults); };
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));
  const start = (data?.total ?? 0) === 0 ? 0 : page * PAGE_SIZE + 1;
  const end = Math.min((page + 1) * PAGE_SIZE, data?.total ?? 0);
  const th = "sticky top-0 border-b border-slate-300 bg-slate-100 px-2.5 py-2 text-[11.5px] font-semibold text-slate-600";
  const td = "border-b border-slate-100 px-2.5 py-2 align-top";

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <DocHeader title="Purchase Register" branchName={p.branchName} fyCode={p.fyCode} />
      <ReportFilters value={filters} calendar={p.calendar} masters={masters} onChange={setFilters} onApply={apply} onReset={reset} busy={busy || !lookups} />
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-slate-200 px-5 py-2 text-[12px] text-slate-600">
        <span>{data ? `${data.total.toLocaleString()} bills · ${start.toLocaleString()}–${end.toLocaleString()} shown` : busy ? "Loading register…" : ""}</span>
        <span className="ml-auto flex flex-wrap items-center gap-4">
          <span>Basic <b className="tabular-nums text-slate-800">{data ? money(data.summary?.basicAmount) : "—"}</b></span>
          <span>Terms <b className="tabular-nums text-slate-800">{data ? money(data.summary?.termAmount) : "—"}</b></span>
          <span>Total <b className="tabular-nums text-slate-800">{data ? money(data.summary?.totalAmount) : "—"}</b></span>
          <button type="button" className="btn" disabled={!data || data.rows.length === 0} onClick={() => exportPage(data!.rows)}><Download size={13} /> Export page</button>
          <button type="button" className="btn" onClick={() => void load()} disabled={busy}><RefreshCw size={13} /> Refresh</button>
        </span>
      </div>
      {lookupError || error ? <p role="alert" className="mx-5 mt-3 text-[13px] text-rose-700">{lookupError || error}</p> : null}
      {applied.masters.productId || applied.masters.locationId
        ? <p className="mx-5 mt-2 text-[11px] text-slate-500">Product and location narrow the register to matching bills; amounts shown remain each bill’s full document totals.</p>
        : null}
      <div className="lg-scroll min-h-0 flex-1 overflow-auto px-5 py-3">
        {busy && !data ? <p className="text-slate-500">Loading…</p> : data && data.rows.length ? (
          <table className="w-full min-w-[1250px] border-collapse text-[12.5px]">
            <thead><tr>
              <th className={`${th} text-left`}>Invoice date</th><th className={`${th} text-left`}>Invoice no.</th><th className={`${th} text-left`}>Vendor</th>
              <th className={`${th} text-left`}>Sub-ledger</th><th className={`${th} text-left`}>Vendor invoice</th><th className={`${th} text-left`}>Agent</th>
              <th className={`${th} text-left`}>Type</th><th className={`${th} text-left`}>Purchase class</th><th className={`${th} text-left`}>Status</th>
              <th className={`${th} text-right`}>Basic</th><th className={`${th} text-right`}>Terms</th><th className={`${th} text-right`}>Total</th>
            </tr></thead>
            <tbody>{data.rows.map((r) => <tr key={r.id} role="link" tabIndex={0} onClick={() => p.onOpenSource("purchase-bills", r.id)} onKeyDown={(e) => { if (e.key === "Enter") p.onOpenSource("purchase-bills", r.id); }} className="cursor-pointer hover:bg-blue-50">
              <td className={`${td} whitespace-nowrap tabular-nums`}>{date(r.invoiceDate, p.calendar)}</td>
              <td className={`${td} font-mono text-blue-700 underline decoration-blue-200 underline-offset-2`}>{r.invoiceNumber}</td>
              <td className={td}><span className="font-mono text-[11px] text-slate-500">{r.vendorCode}</span> {r.vendorName}</td>
              <td className={td}>{r.subLedgerName ? <><span className="font-mono text-[11px] text-slate-500">{r.subLedgerCode}</span> {r.subLedgerName}</> : "—"}</td>
              <td className={td}>{r.vendorInvoiceNo || "—"}</td><td className={td}>{r.agentName || "—"}</td>
              <td className={td}>{r.invoiceType === "IMPORT" ? "Import" : "Local"}</td><td className={td}>{PURCHASE_TYPES[r.purchaseType] ?? r.purchaseType}</td>
              <td className={td}><span className={`rounded px-1.5 py-0.5 text-[10.5px] ${r.state === "POSTED" ? "bg-emerald-50 text-emerald-800" : r.state === "DRAFT" ? "bg-slate-100 text-slate-700" : "bg-amber-50 text-amber-800"}`}>{STATES[r.state] ?? r.state}</span></td>
              <td className={`${td} text-right tabular-nums`}>{money(r.basicAmount)}</td><td className={`${td} text-right tabular-nums`}>{money(r.termAmount)}</td><td className={`${td} text-right font-medium tabular-nums`}>{money(r.totalAmount)}</td>
            </tr>)}</tbody>
          </table>
        ) : data ? <p className="py-8 text-center text-[13px] text-slate-500">No purchase bills match these filters.</p> : !lookupError && <p className="text-slate-500">Loading purchase masters…</p>}
      </div>
      <div className="flex shrink-0 items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-2 text-[12px] text-slate-600">
        <span>Showing document totals in the selected branch and date range.</span>
        <div className="flex items-center gap-2"><button className="btn" type="button" disabled={page <= 0 || busy} onClick={() => setPage((v) => Math.max(0, v - 1))}>Previous</button><span>Page {Math.min(page + 1, totalPages)} of {totalPages}</span><button className="btn" type="button" disabled={page + 1 >= totalPages || busy} onClick={() => setPage((v) => v + 1)}>Next</button></div>
      </div>
    </section>
  );
}
