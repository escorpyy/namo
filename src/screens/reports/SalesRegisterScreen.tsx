import type { BranchChoice } from "../../types";
import { Fragment, useCallback, useEffect, useMemo, useState, type MutableRefObject } from "react";
import { Download } from "lucide-react";
import { salesInvoiceApi, type SalesInvoiceRow, type RegisterSummary } from "../../api";
import { DocHeader, groupIN } from "../../components/purchase/Bits";
import { ReportFilters, emptyReportFilters, type ReportFilterValues, type ReportMasterFilter } from "../../components/reports/ReportFilters";
import { ProductLinesRow, ProductLinesToggle, useProductLines, useShowProductLines } from "../../components/reports/ProductLines";
import type { StatusInfo } from "../../types";
import { adToBs } from "../../lib/nepaliDate";
import { useScreenRefresh } from "../../shell/useScreenRefresh";

const PAGE_SIZE = 100;
const INVOICE_TYPES = { LOCAL: "Local", EXPORT: "Export" } as const;
const SALES_TYPES = { GOODS_SALES: "Goods sales", SERVICE_SALES: "Service sales" } as const;
const STATES = { DRAFT: "Draft", POSTED: "Posted", REVERSED: "Reversed", REVERSAL: "Reversal" } as const;
const money = (value: string | number | undefined) => groupIN(Number(value || 0).toFixed(2));
const date = (value: string | null | undefined, calendar: "BS" | "AD") => !value ? "—" : calendar === "BS" ? adToBs(value) ?? value : value;
const opts = (rows: { id: number; code: string; name: string }[]) => rows.map((r) => ({ value: r.id, label: r.name }));
const csvCell = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
function exportPage(rows: SalesInvoiceRow[]) {
  const header = ["Invoice Date", "Invoice No", "Customer", "Sub-ledger", "Agent", "Invoice Type", "Sales Type", "Status", "Basic Amount", "Terms", "Total Amount"];
  const body = rows.map((r) => [r.invoiceDate, r.invoiceNumber, r.customerName, r.subLedgerName, r.agentName, INVOICE_TYPES[r.invoiceType], SALES_TYPES[r.salesType], STATES[r.state], r.basicAmount, r.termAmount, r.totalAmount].map(csvCell).join(","));
  const blob = new Blob(["\uFEFF" + [header.map(csvCell).join(","), ...body].join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob), a = document.createElement("a"); a.href = url; a.download = "sales-register.csv"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function SalesRegisterScreen(p: {
  companyId: number; branchId: BranchChoice; /** A real branch, for pickers that need one. */ lookupBranch: number; userId: number; branchName: string; fyCode: string; fyStart: string; fyEnd: string; calendar: "BS" | "AD";
  setStatus: (s: StatusInfo) => void; dirtyRef: MutableRefObject<boolean>; onOpenSource: (screen: string, id: number) => void;
}) {
  const [lookups, setLookups] = useState<Awaited<ReturnType<typeof salesInvoiceApi.lookups>> | null>(null);
  const [lookupError, setLookupError] = useState("");
  const defaults = useMemo(() => emptyReportFilters(p.fyStart, p.fyEnd), [p.fyStart, p.fyEnd]);
  const [filters, setFilters] = useState<ReportFilterValues>(defaults), [applied, setApplied] = useState<ReportFilterValues>(defaults);
  const [page, setPage] = useState(0), [data, setData] = useState<{ total: number; rows: SalesInvoiceRow[]; summary?: RegisterSummary } | null>(null);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);

  useEffect(() => { let live = true; salesInvoiceApi.lookups({ companyId: p.companyId, branchId: p.lookupBranch, userId: p.userId }).then((r) => { if (live) setLookups(r); }).catch((e: Error) => { if (live) setLookupError(e.message || "Could not load sales masters."); }); return () => { live = false; }; }, [p.companyId, p.branchId, p.userId]);
  useEffect(() => { p.dirtyRef.current = false; }, [p.dirtyRef]);
  const masters = useMemo<ReportMasterFilter[]>(() => !lookups ? [] : [
    { key: "customerGLId", label: "Customer", options: opts(lookups.customers) },
    { key: "subLedgerId", label: "Sub-ledger", options: opts(lookups.subLedgers) },
    { key: "agentId", label: "Agent", options: opts(lookups.agents) },
    { key: "productId", label: "Product", options: lookups.products.map((r) => ({ value: r.id, label: r.description })) },
    { key: "locationId", label: "Location", options: opts(lookups.locations) },
    { key: "termId", label: "Sales term", options: lookups.terms.map((r) => ({ value: r.id, label: r.name })) },
    { key: "invoiceType", label: "Invoice type", options: Object.entries(INVOICE_TYPES).map(([value, label]) => ({ value, label })) },
    { key: "salesType", label: "Sales type", options: Object.entries(SALES_TYPES).map(([value, label]) => ({ value, label })) },
    { key: "status", label: "Status", options: Object.entries(STATES).map(([value, label]) => ({ value, label })) },
  ], [lookups]);
  const load = useCallback(async () => {
    if (!lookups) return;
    setBusy(true); setError(""); setData(null);
    try {
      const m = applied.masters;
      setData(await salesInvoiceApi.list({ companyId: p.companyId, branchId: p.branchId, fiscalYear: "", from: applied.from || undefined, to: applied.to || undefined,
        customerGLId: m.customerGLId ? Number(m.customerGLId) : undefined, subLedgerId: m.subLedgerId ? Number(m.subLedgerId) : undefined,
        agentId: m.agentId ? Number(m.agentId) : undefined, productId: m.productId ? Number(m.productId) : undefined,
        locationId: m.locationId ? Number(m.locationId) : undefined, termId: m.termId ? Number(m.termId) : undefined,
        invoiceType: m.invoiceType || undefined, salesType: m.salesType || undefined, status: m.status || undefined, limit: PAGE_SIZE, offset: page * PAGE_SIZE }));
    } catch (e) { setError((e as Error).message || "Could not load the Sales Register."); } finally { setBusy(false); }
  }, [lookups, applied, page, p.companyId, p.branchId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => p.setStatus({ mode: "view", count: data?.total ?? 0, shown: data?.rows.length ?? 0, message: error || (busy || !data ? "Loading…" : "Ready"), kind: error ? "err" : "info", hints: ["Filter by date and sales masters", "Select a row to open its sales invoice"] }), [data, error, busy, p.setStatus]);

  const [showLines, setShowLines] = useShowProductLines();
  const productLines = useProductLines(showLines, p.companyId, p.branchId, (data?.rows ?? []).map((r) => ({ source: "SALES_INVOICE" as const, id: r.id })));
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE)), start = (data?.total ?? 0) ? page * PAGE_SIZE + 1 : 0, end = Math.min((page + 1) * PAGE_SIZE, data?.total ?? 0);
  const th = "sticky top-0 border-b border-slate-300 bg-slate-100 px-2.5 py-2 text-left text-[11.5px] font-semibold text-slate-600", td = "border-b border-slate-100 px-2.5 py-2 align-top";
  useScreenRefresh(() => { if (!busy) void load(); });
  return <section className="flex min-h-0 min-w-0 flex-1 flex-col">
    <DocHeader title="Sales Register" branchName={p.branchName} fyCode={p.fyCode} />
    <ReportFilters value={filters} calendar={p.calendar} masters={masters} onChange={setFilters} onApply={() => { setPage(0); setApplied({ ...filters, masters: { ...filters.masters } }); }} onReset={() => { setFilters(defaults); setPage(0); setApplied(defaults); }} busy={busy || !lookups} />
    <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-slate-200 px-5 py-2 text-[12px] text-slate-600">
      <span>{data ? `${data.total.toLocaleString()} invoices · ${start.toLocaleString()}–${end.toLocaleString()} shown` : busy ? "Loading register…" : ""}</span>
      <span className="ml-auto flex flex-wrap items-center gap-4"><span>Basic <b className="tabular-nums text-slate-800">{data ? money(data.summary?.basicAmount) : "—"}</b></span><span>Terms <b className="tabular-nums text-slate-800">{data ? money(data.summary?.termAmount) : "—"}</b></span><span>Total <b className="tabular-nums text-slate-800">{data ? money(data.summary?.totalAmount) : "—"}</b></span>
        <ProductLinesToggle show={showLines} onChange={setShowLines} />
        <button type="button" className="btn" disabled={!data?.rows.length} onClick={() => data && exportPage(data.rows)}><Download size={13} /> Export page</button></span>
    </div>
    {lookupError || error || productLines.error ? <p role="alert" className="mx-5 mt-3 text-[13px] text-rose-700">{lookupError || error || productLines.error}</p> : null}
    {applied.masters.productId || applied.masters.locationId ? <p className="mx-5 mt-2 text-[11px] text-slate-500">Product and location narrow the report to matching invoices; amounts shown remain each invoice’s full document totals.</p> : null}
    <div className="lg-scroll min-h-0 flex-1 overflow-auto px-5 py-3">{busy && !data ? <p className="text-slate-500">Loading…</p> : data?.rows.length ? <table className="rpt w-full min-w-[1250px] border-collapse text-[12.5px]"><thead><tr>
      <th className={th}>Invoice date</th><th className={th}>Invoice no.</th><th className={th}>Customer</th><th className={th}>Sub-ledger</th><th className={th}>Agent</th><th className={th}>Invoice type</th><th className={th}>Sales type</th><th className={th}>Status</th><th className={`${th} text-right`}>Basic</th><th className={`${th} text-right`}>Terms</th><th className={`${th} text-right`}>Total</th>
    </tr></thead><tbody>{data.rows.map((r) => <Fragment key={r.id}><tr role="link" tabIndex={0} onClick={() => p.onOpenSource("sales-invoices", r.id)} onKeyDown={(e) => { if (e.key === "Enter") p.onOpenSource("sales-invoices", r.id); }} className="cursor-pointer hover:bg-blue-50">
      <td className={`${td} whitespace-nowrap tabular-nums`}>{date(r.invoiceDate, p.calendar)}</td><td className={`${td} font-mono text-blue-700 underline decoration-blue-200 underline-offset-2`}>{r.invoiceNumber}</td><td className={td}><span className="font-mono text-[11px] text-slate-500">{r.customerCode}</span> {r.customerName}</td>
      <td className={td}>{r.subLedgerName ? `${r.subLedgerCode} · ${r.subLedgerName}` : "—"}</td><td className={td}>{r.agentName || "—"}</td><td className={td}>{INVOICE_TYPES[r.invoiceType]}</td><td className={td}>{SALES_TYPES[r.salesType]}</td><td className={td}>{STATES[r.state]}</td>
      <td className={`${td} text-right tabular-nums`}>{money(r.basicAmount)}</td><td className={`${td} text-right tabular-nums`}>{money(r.termAmount)}</td><td className={`${td} text-right font-medium tabular-nums`}>{money(r.totalAmount)}</td>
    </tr>{showLines && <ProductLinesRow lines={productLines.lines[`SALES_INVOICE:${r.id}`]} loading={productLines.loading} columns={11} />}</Fragment>)}</tbody></table> : data ? <p className="py-8 text-center text-[13px] text-slate-500">No sales invoices match these filters.</p> : !lookupError && <p className="text-slate-500">Loading sales masters…</p>}</div>
    <div className="flex shrink-0 items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-2 text-[12px] text-slate-600"><span>Showing document totals in the selected branch and date range.</span><div className="flex items-center gap-2"><button className="btn" type="button" disabled={page <= 0 || busy} onClick={() => setPage((v) => Math.max(0, v - 1))}>Previous</button><span>Page {Math.min(page + 1, totalPages)} of {totalPages}</span><button className="btn" type="button" disabled={page + 1 >= totalPages || busy} onClick={() => setPage((v) => v + 1)}>Next</button></div></div>
  </section>;
}
