import type { BranchChoice } from "../../types";
import { Fragment, useCallback, useEffect, useMemo, useState, type MutableRefObject } from "react";
import { Download } from "lucide-react";
import { returnsApi, type RegisterSummary, type ReturnKind, type ReturnRegisterRow } from "../../api";
import { DocHeader, groupIN } from "../../components/purchase/Bits";
import { ReportFilters, emptyReportFilters, type ReportFilterValues, type ReportMasterFilter } from "../../components/reports/ReportFilters";
import { returnLookups } from "../returns/returnCommon";
import { ProductLinesRow, ProductLinesToggle, useProductLines, useShowProductLines } from "../../components/reports/ProductLines";
import type { StatusInfo } from "../../types";
import { adToBs } from "../../lib/nepaliDate";
import { useScreenRefresh } from "../../shell/useScreenRefresh";

const PAGE_SIZE = 100;
const STATES = { DRAFT: "Draft", POSTED: "Posted", REVERSED: "Reversed", REVERSAL: "Reversal" } as const;
const money = (value: string | number | undefined) => groupIN(Number(value || 0).toFixed(2));
const date = (value: string | null | undefined, calendar: "BS" | "AD") => !value ? "—" : calendar === "BS" ? adToBs(value) ?? value : value;
const opts = (rows: { id: number; code: string; name: string }[]) => rows.map((r) => ({ value: r.id, label: r.name }));
const csvCell = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
function exportPage(rows: ReturnRegisterRow[], kind: ReturnKind) {
  const party = kind === "PURCHASE" ? "Vendor" : "Customer";
  const header = ["Return Date", "Return No", party, "Sub-ledger", "Agent", "Against", kind === "PURCHASE" ? "Vendor Credit Note" : "Customer Debit Note", "Source", "Status", "Basic Amount", "Terms", "Total Amount"];
  const body = rows.map((r) => [r.documentDate, r.documentNumber, r.partyName, r.subLedgerName, r.agentName, r.against, r.partyNoteNo, r.source === "BILL" ? "Purchase bill return" : "Return note", STATES[r.state], r.basicAmount, r.termAmount, r.totalAmount].map(csvCell).join(","));
  const blob = new Blob(["\uFEFF" + [header.map(csvCell).join(","), ...body].join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob), a = document.createElement("a"); a.href = url; a.download = kind === "PURCHASE" ? "purchase-return-register.csv" : "sales-return-register.csv"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function ReturnRegisterScreen(p: {
  kind: ReturnKind; companyId: number; branchId: BranchChoice; /** A real branch, for pickers that need one. */ lookupBranch: number; userId: number; branchName: string; fyCode: string; fyStart: string; fyEnd: string; calendar: "BS" | "AD";
  setStatus: (s: StatusInfo) => void; dirtyRef: MutableRefObject<boolean>; onOpenSource: (screen: string, id: number) => void;
}) {
  const isPurchase = p.kind === "PURCHASE", partyLabel = isPurchase ? "Vendor" : "Customer";
  const [lookups, setLookups] = useState<Awaited<ReturnType<typeof returnLookups>> | null>(null), [lookupError, setLookupError] = useState("");
  const defaults = useMemo(() => emptyReportFilters(p.fyStart, p.fyEnd), [p.fyStart, p.fyEnd]);
  const [filters, setFilters] = useState<ReportFilterValues>(defaults), [applied, setApplied] = useState<ReportFilterValues>(defaults);
  const [page, setPage] = useState(0), [data, setData] = useState<{ total: number; rows: ReturnRegisterRow[]; summary: RegisterSummary } | null>(null);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);

  useEffect(() => { let live = true; returnLookups(p.kind, p.companyId, p.lookupBranch, p.userId).then((r) => { if (live) setLookups(r); }).catch((e: Error) => { if (live) setLookupError(e.message || "Could not load return masters."); }); return () => { live = false; }; }, [p.kind, p.companyId, p.branchId, p.userId]);
  useEffect(() => { p.dirtyRef.current = false; }, [p.dirtyRef]);
  const masters = useMemo<ReportMasterFilter[]>(() => !lookups ? [] : [
    { key: "partyGLId", label: partyLabel, options: opts(lookups.vendors) },
    { key: "subLedgerId", label: "Sub-ledger", options: opts(lookups.subLedgers) },
    { key: "agentId", label: "Agent", options: opts(lookups.agents) },
    { key: "productId", label: "Product", options: lookups.products.map((r) => ({ value: r.id, label: r.description })) },
    { key: "locationId", label: "Location", options: opts(lookups.locations) },
    { key: "status", label: "Status", options: Object.entries(STATES).map(([value, label]) => ({ value, label })) },
  ], [lookups, partyLabel]);
  const load = useCallback(async () => {
    if (!lookups) return;
    setBusy(true); setError(""); setData(null);
    try {
      const m = applied.masters;
      setData(await returnsApi.register({ companyId: p.companyId, branchId: p.branchId, kind: p.kind, from: applied.from || undefined, to: applied.to || undefined,
        partyGLId: m.partyGLId ? Number(m.partyGLId) : undefined, subLedgerId: m.subLedgerId ? Number(m.subLedgerId) : undefined,
        agentId: m.agentId ? Number(m.agentId) : undefined, productId: m.productId ? Number(m.productId) : undefined,
        locationId: m.locationId ? Number(m.locationId) : undefined, status: m.status || undefined, limit: PAGE_SIZE, offset: page * PAGE_SIZE }));
    } catch (e) { setError((e as Error).message || "Could not load the Return Register."); } finally { setBusy(false); }
  }, [lookups, applied, page, p.companyId, p.branchId, p.kind]);
  useEffect(() => { void load(); }, [load]);
  const title = isPurchase ? "Purchase Return Register" : "Sales Return Register";
  useEffect(() => p.setStatus({ mode: "view", count: data?.total ?? 0, shown: data?.rows.length ?? 0, message: error || (busy || !data ? "Loading…" : "Ready"), kind: error ? "err" : "info", hints: ["Filter returns by date and related masters", "Select a row to open its source return document"] }), [data, error, busy, p.setStatus]);
  const [showLines, setShowLines] = useShowProductLines();
  const lineSource = (r: ReturnRegisterRow) => (r.source === "BILL" ? "PURCHASE_BILL" as const : "RETURN_NOTE" as const);
  const productLines = useProductLines(showLines, p.companyId, p.branchId, (data?.rows ?? []).map((r) => ({ source: lineSource(r), id: r.id })));
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE)), start = (data?.total ?? 0) ? page * PAGE_SIZE + 1 : 0, end = Math.min((page + 1) * PAGE_SIZE, data?.total ?? 0);
  const th = "sticky top-0 border-b border-slate-300 bg-slate-100 px-2.5 py-2 text-left text-[11.5px] font-semibold text-slate-600", td = "border-b border-slate-100 px-2.5 py-2 align-top";
  useScreenRefresh(() => { if (!busy) void load(); });
  return <section className="flex min-h-0 min-w-0 flex-1 flex-col">
    <DocHeader title={title} branchName={p.branchName} fyCode={p.fyCode} />
    <ReportFilters value={filters} calendar={p.calendar} masters={masters} onChange={setFilters} onApply={() => { setPage(0); setApplied({ ...filters, masters: { ...filters.masters } }); }} onReset={() => { setFilters(defaults); setPage(0); setApplied(defaults); }} busy={busy || !lookups} />
    <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-slate-200 px-5 py-2 text-[12px] text-slate-600">
      <span>{data ? `${data.total.toLocaleString()} returns · ${start.toLocaleString()}–${end.toLocaleString()} shown` : busy ? "Loading register…" : ""}</span>
      <span className="ml-auto flex flex-wrap items-center gap-4"><span>Basic <b className="tabular-nums text-slate-800">{data ? money(data.summary.basicAmount) : "—"}</b></span><span>Terms <b className="tabular-nums text-slate-800">{data ? money(data.summary.termAmount) : "—"}</b></span><span>Total <b className="tabular-nums text-slate-800">{data ? money(data.summary.totalAmount) : "—"}</b></span>
        <ProductLinesToggle show={showLines} onChange={setShowLines} />
        <button type="button" className="btn" disabled={!data?.rows.length} onClick={() => data && exportPage(data.rows, p.kind)}><Download size={13} /> Export page</button></span>
    </div>
    {lookupError || error || productLines.error ? <p role="alert" className="mx-5 mt-3 text-[13px] text-rose-700">{lookupError || error || productLines.error}</p> : null}
    {applied.masters.productId || applied.masters.locationId ? <p className="mx-5 mt-2 text-[11px] text-slate-500">Product and location narrow the report to matching return documents; amounts shown remain the full document totals.</p> : null}
    <div className="lg-scroll min-h-0 flex-1 overflow-auto px-5 py-3">{busy && !data ? <p className="text-slate-500">Loading…</p> : data?.rows.length ? <table className="rpt w-full min-w-[1150px] border-collapse text-[12.5px]"><thead><tr>
      <th className={th}>Return date</th><th className={th}>Return no.</th><th className={th}>{partyLabel}</th><th className={th}>Sub-ledger</th><th className={th}>Agent</th><th className={th}>Against</th><th className={th}>{isPurchase ? "Vendor credit note" : "Customer debit note"}</th><th className={th}>Source</th><th className={th}>Status</th><th className={`${th} text-right`}>Basic</th><th className={`${th} text-right`}>Terms</th><th className={`${th} text-right`}>Total</th>
    </tr></thead><tbody>{data.rows.map((r) => { const sourceScreen = r.source === "BILL" ? "purchase-bills" : isPurchase ? "purchase-returns" : "sales-returns"; return <Fragment key={`${r.source}:${r.id}`}><tr role="link" tabIndex={0} onClick={() => p.onOpenSource(sourceScreen, r.id)} onKeyDown={(e) => { if (e.key === "Enter") p.onOpenSource(sourceScreen, r.id); }} className="cursor-pointer hover:bg-blue-50">
      <td className={`${td} whitespace-nowrap tabular-nums`}>{date(r.documentDate, p.calendar)}</td><td className={`${td} font-mono text-blue-700 underline decoration-blue-200 underline-offset-2`}>{r.documentNumber}</td><td className={td}><span className="font-mono text-[11px] text-slate-500">{r.partyCode}</span> {r.partyName}</td>
      <td className={td}>{r.subLedgerName ? `${r.subLedgerCode} · ${r.subLedgerName}` : "—"}</td><td className={td}>{r.agentName || "—"}</td><td className={td}>{r.against || "—"}</td><td className={td}>{r.partyNoteNo || "—"}</td><td className={td}>{r.source === "BILL" ? "Purchase bill return" : "Return note"}</td><td className={td}>{STATES[r.state] ?? r.state}</td>
      <td className={`${td} text-right tabular-nums`}>{money(r.basicAmount)}</td><td className={`${td} text-right tabular-nums`}>{money(r.termAmount)}</td><td className={`${td} text-right font-medium tabular-nums`}>{money(r.totalAmount)}</td>
    </tr>{showLines && <ProductLinesRow lines={productLines.lines[`${lineSource(r)}:${r.id}`]} loading={productLines.loading} columns={12} />}</Fragment>; })}</tbody></table> : data ? <p className="py-8 text-center text-[13px] text-slate-500">No returns match these filters.</p> : !lookupError && <p className="text-slate-500">Loading return masters…</p>}</div>
    <div className="flex shrink-0 items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-2 text-[12px] text-slate-600"><span>Showing document totals in the selected branch and date range.</span><div className="flex items-center gap-2"><button className="btn" type="button" disabled={page <= 0 || busy} onClick={() => setPage((v) => Math.max(0, v - 1))}>Previous</button><span>Page {Math.min(page + 1, totalPages)} of {totalPages}</span><button className="btn" type="button" disabled={page + 1 >= totalPages || busy} onClick={() => setPage((v) => v + 1)}>Next</button></div></div>
  </section>;
}
