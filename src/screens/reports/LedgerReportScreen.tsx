import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Download, Filter, ListTree, RefreshCw, Search, X } from "lucide-react";
import { ledgerReportApi, type LedgerReportLookups, type LedgerReportResult, type LedgerReportRow } from "../../api";
import { Combobox, type ComboOption } from "../../components/Combobox";
import { DateInput } from "../../components/DateInput";
import { adToBs } from "../../lib/nepaliDate";
import { readGroupTotalsPlacement, writeGroupTotalsPlacement, type GroupTotalsPlacement } from "../../lib/reportGroupTotals";
import { amount, balanceOf, balanceText, buildBlocks, csvCell, DETAIL_GROUPS, detailShowAll, fmtMinor, minor, money, monthsOf, netBlockOf, parseDetailShow, pickInitialMonth, qtyText, rateText, todayLocal, voucherRef, type DetailKey, type DetailShow, type LedgerBlock } from "../../lib/ledgerReportLayout";
import { buildLedgerGroupTree, buildServerGroupTree, firstLedgerGroupRow, groupTotalOf, LEDGER_GROUP_FIELDS, type LedgerGroupFieldId, type LedgerGroupNode } from "../../lib/ledgerReportGrouping";
import type { StatusInfo } from "../../types";

type Ledger = LedgerReportLookups["ledgers"][number];
export type Query = {
  from: string; to: string;
  ledgerIds: number[]; allLedgers: boolean; // nothing chosen yet = neither: the screen waits for a ledger instead of querying everything
  /** Other criteria are things to include: none ticked in a list = no limit; the two statuses always keep at least one ticked. */
  subLedgerIds: number[]; productIds: number[]; posted: boolean; drafts: boolean; search: string;
};
type Remembered = { recent: number[]; all: boolean };

const PAGE_SIZE = 200;
const ALL = "__all", MULTI = "__multi";
const DETAIL_STORE = "ledgerReport.detailFields";
const FIND_LIMIT = 200; // a long list (products) shows this many matches at a time; typing narrows it
/** The "other criteria" as the API takes them (Posted only with nothing ticked in the lists is the plain default and sends nothing special). */
export const filterParams = (q: Query) => ({
  subLedgerId: q.subLedgerIds.join(",") || undefined,
  productId: q.productIds.join(",") || undefined,
  status: q.posted && q.drafts ? "ALL" : q.drafts ? "DRAFT" : "POSTED",
});
const defaultCriteria = () => ({ subLedgerIds: [] as number[], productIds: [] as number[], posted: true, drafts: false, search: "" });

const storeKey = (companyId: number) => `namo.ledgerReport.${companyId}`;
function readRemembered(companyId: number): Remembered {
  try {
    const v = JSON.parse(localStorage.getItem(storeKey(companyId)) ?? "null");
    if (v && Array.isArray(v.recent)) return { recent: v.recent.filter((x: unknown) => Number.isInteger(x)).slice(0, 8), all: v.all === true };
  } catch { /* storage unavailable or corrupt: start fresh */ }
  return { recent: [], all: false };
}
function writeRemembered(companyId: number, r: Remembered) { try { localStorage.setItem(storeKey(companyId), JSON.stringify(r)); } catch { /* ignore */ } }

const shownDate = (v: string, calendar: "BS" | "AD") => calendar === "BS" ? adToBs(v) ?? v : v;
const statusTag = (r: LedgerReportRow) => !r.posted ? { text: "Draft", cls: "bg-amber-50 text-amber-700 ring-amber-200" }
  : r.hasReversal ? { text: "Reversed", cls: "bg-rose-50 text-rose-700 ring-rose-200" }
  : r.reversalOfId ? { text: "Reversal", cls: "bg-slate-100 text-slate-600 ring-slate-200" } : null;
const rowKey = (r: LedgerReportRow) => `${r.kind}-${r.lineId}`; // journal and cash/bank lines have separate id sequences
const particulars = (r: LedgerReportRow) => r.narration || r.remarks || `${r.sourceLabel} ${r.sourceNumber}`;
const th = "lg-th whitespace-nowrap px-3 py-1.5 text-left";
const td = "border-b border-slate-100 px-3 py-1 align-middle";
const balanceSides = (value: string) => {
  const n = minor(value);
  return { debit: n > 0n ? n : 0n, credit: n < 0n ? -n : 0n };
};

/** Under the product lines of a bill: the items total, each term with its sign, and the net amount the party's ledger carries. */
function NetSummary({ block }: { block: NonNullable<ReturnType<typeof netBlockOf>> }) {
  const row = "flex justify-between gap-4";
  return (
    <div className="mt-1.5 rounded border border-slate-200 bg-slate-50 px-2 py-1.5 text-[12px] tabular-nums">
      <div className={`${row} font-medium`}><span>Total</span><span>{fmtMinor(block.basic)}</span></div>
      {block.terms.map((t, i) => <div key={i} className={`${row} text-slate-600`}><span className="truncate">{t.sign} {t.name}</span><span>{fmtMinor(t.amount)}</span></div>)}
      {block.other !== 0n && <div className={`${row} text-slate-500`}><span>Other adjustments</span><span>{fmtMinor(block.other)}</span></div>}
      <div className={`${row} mt-1 border-t border-slate-300 pt-1 font-semibold text-slate-900`}><span>Net amount</span><span>{fmtMinor(block.net)}</span></div>
      <p className={`mt-1 text-[10px] ${block.ties ? "text-emerald-700" : "text-slate-500"}`}>{block.ties ? "✓ Matches this ledger line" : `This ledger line is ${fmtMinor(block.ledgerLine)}, a part of the bill`}</p>
    </div>
  );
}

type CheckItem = { id: number; label: string; find: string };
/** A searchable list of checkboxes: tick what to include; nothing ticked means no limit. Enter in the search box ticks the first match. */
export function CheckList({ title, items, selected, onChange, placeholder, emptyText }: { title: string; items: CheckItem[]; selected: number[]; onChange: (ids: number[]) => void; placeholder: string; emptyText: string }) {
  const [find, setFind] = useState("");
  const f = find.trim().toLowerCase();
  const matches = items.filter((x) => !f || x.find.includes(f));
  const shown = matches.slice(0, FIND_LIMIT), chosen = new Set(selected);
  const pick = (id: number, on: boolean) => onChange(on ? (chosen.has(id) ? selected : [...selected, id]) : selected.filter((x) => x !== id));
  return (
    <fieldset className="rounded-lg border border-slate-200 bg-white p-3">
      <legend className="sr-only">{title}</legend>
      <div className="mb-2 flex items-center gap-3 text-[12px]"><span className="font-semibold text-slate-800">{title}</span><button type="button" className="text-cobalt-700 hover:underline" onClick={() => onChange([])}>Clear</button><span className="ml-auto text-slate-400">{selected.length ? `${selected.length} selected` : "All (none ticked)"}</span></div>
      <label className="mb-2 flex items-center gap-2 rounded border border-slate-300 bg-white px-2 py-1"><Search size={13} className="text-slate-400" /><input value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); const hit = matches[0]; if (hit) { pick(hit.id, true); setFind(""); } } }} placeholder={placeholder} className="w-full bg-transparent text-[12px] outline-none" /></label>
      <div className="max-h-44 space-y-0.5 overflow-y-auto">
        {shown.map((x) => <label key={x.id} className="flex items-center gap-2 rounded px-1 py-1 text-[12px] hover:bg-slate-50"><input type="checkbox" checked={chosen.has(x.id)} onChange={(e) => pick(x.id, e.target.checked)} className="h-4 w-4 accent-cobalt-700" /><span className="truncate">{x.label}</span></label>)}
        {matches.length === 0 && <p className="px-1 py-2 text-[12px] text-slate-500">{items.length ? `Nothing matches “${find}”.` : emptyText}</p>}
        {matches.length > shown.length && <p className="px-1 py-1 text-[11px] text-slate-400">Showing the first {FIND_LIMIT} of {matches.length}: type to narrow.</p>}
      </div>
    </fieldset>
  );
}

export function RowDetail({ r, show = detailShowAll() }: { r: LedgerReportRow; show?: DetailShow }) {
  const h = "mb-1 text-[12px] font-semibold text-slate-500";
  const net = netBlockOf(r);
  const showProducts = show.products && r.products.length > 0; // only vouchers recorded with products have product lines; cash, bank and journal vouchers do not
  const showNet = show.terms && !!net;
  const voucher = [
    show.voucher && <p key="voucher"><b>{r.sourceLabel}:</b> {r.sourceNumber}</p>,
    show.ledger && <p key="ledger"><b>Ledger:</b> {r.ledgerName} <span className="font-mono text-[11px] text-slate-500">{r.ledgerCode}</span>{r.subLedgerName ? ` · ${r.subLedgerName}` : ""}</p>,
    show.reference && <p key="reference"><b>Reference:</b> {r.reference || "—"}</p>,
    show.remarks && <p key="remarks"><b>Remarks:</b> {r.remarks || "—"}</p>,
    show.narration && <p key="narration"><b>Narration:</b> {r.narration || "—"}</p>,
    show.breakup && r.parts.length > 1 && <div key="breakup" className="mt-1"><b>Breakup:</b>{r.parts.map((x, i) => <div key={i} className="flex justify-between gap-4 tabular-nums"><span>{x.narration}</span><span className="whitespace-nowrap">{Number(x.debit) ? `${amount(x.debit)} Dr` : `${amount(x.credit)} Cr`}</span></div>)}</div>,
  ].filter(Boolean);
  const trail = [
    show.status && <p key="status"><b>Status:</b> {r.posted ? "Posted" : "Draft"}</p>,
    show.postedAt && <p key="postedAt"><b>Posted date:</b> {r.postedAt ? new Date(r.postedAt).toLocaleString() : "—"}</p>,
    show.postedBy && <p key="postedBy"><b>Posted by:</b> {r.postedByName || "—"}</p>,
    show.voucherKind && <p key="voucherKind"><b>Voucher kind:</b> {r.voucherLabel}</p>,
    show.reversal && <p key="reversal"><b>Reversal link:</b> {r.reversalOfId ? `Reverses voucher ID ${r.reversalOfId}` : r.hasReversal ? "A posted reversal exists" : "—"}</p>,
  ].filter(Boolean);
  const sections = [
    voucher.length > 0 && <div key="voucher"><h3 className={h}>Voucher detail</h3>{voucher}</div>,
    trail.length > 0 && <div key="trail"><h3 className={h}>Posting trail</h3>{trail}</div>,
    (showProducts || showNet) && <div key="products"><h3 className={h}>Products / lines</h3>
      {showProducts && <div className="space-y-1">{r.products.map((x, i) => <div key={`${x.id}-${i}`} className="rounded border border-slate-200 bg-white px-2 py-1"><b>{x.description}</b><div className="text-[11px] tabular-nums text-slate-500">{qtyText(x.qty)} {x.unit}{x.altQty ? ` · ${qtyText(x.altQty)} ${x.altUnit}` : ""} × {rateText(x.rate)} · {amount(x.amount)}</div>{(x.location || x.batch || x.expiry) && <div className="text-[10px] text-slate-400">{[x.location, x.batch && `Batch ${x.batch}`, x.expiry && `Expires ${x.expiry}`].filter(Boolean).join(" · ")}</div>}</div>)}</div>}
      {showNet && net && <NetSummary block={net} />}</div>,
  ].filter(Boolean);
  if (!sections.length) return <p className="text-[12px] text-slate-500">Nothing to show for this line. Choose the fields to show under Filters, "Show in Details".</p>;
  return <div className={`grid gap-4 text-[12px] ${sections.length >= 3 ? "md:grid-cols-3" : sections.length === 2 ? "md:grid-cols-2" : ""}`}>{sections}</div>;
}

/** Opening / brought-forward / carried-forward / closing line of one ledger. */
function EdgeRow({ label, balance, debit, credit, cols, strong, title }: { label: string; balance: bigint; debit?: bigint; credit?: bigint; cols: number; strong?: boolean; title?: string }) {
  const cell = `px-3 py-1 text-right tabular-nums ${strong ? "border-t border-slate-300 font-semibold text-slate-900" : "italic text-slate-600"}`;
  return (
    <tr data-tone={strong ? "sub" : undefined} className="bg-slate-50" title={title}>
      <td colSpan={cols - 3} className={`px-3 py-1 ${strong ? "border-t border-slate-300 font-semibold text-slate-900" : "italic text-slate-600"}`}>{label}</td>
      <td className={cell}>{debit !== undefined ? fmtMinor(debit) : ""}</td><td className={cell}>{credit !== undefined ? fmtMinor(credit) : ""}</td><td className={`${cell} whitespace-nowrap font-medium`}>{balanceOf(balance)}</td>
    </tr>
  );
}

export default function LedgerReportScreen(p: {
  companyId: number; branchId: number; userId: number; branchName: string; fyCode: string; fyStart: string; fyEnd: string; calendar: "BS" | "AD";
  initialLedgerId?: number;
  setStatus: (s: StatusInfo) => void; dirtyRef: MutableRefObject<boolean>;
  /** Ctrl+Enter on a line: open the source record (screen id of its module, record id) in that module's workspace, in view mode. */
  onOpenSource: (screen: string, docId: number) => void;
}) {
  const months = useMemo(() => monthsOf(p.fyStart, p.fyEnd, p.calendar), [p.fyStart, p.fyEnd, p.calendar]);
  const makeQuery = (): Query => {
    const m = pickInitialMonth(months, todayLocal());
    return { from: m?.from ?? p.fyStart, to: m?.to ?? p.fyEnd, ledgerIds: [], allLedgers: false, ...defaultCriteria() };
  };
  const [query, setQuery] = useState<Query>(makeQuery);
  const [draft, setDraft] = useState<Query>(query);
  // Which fields the Details of a line show: a view choice (no new fetch), remembered in this browser.
  const [detailShow, setDetailShow] = useState<DetailShow>(() => { try { return parseDetailShow(localStorage.getItem(DETAIL_STORE)); } catch { return detailShowAll(); } });
  const [draftShow, setDraftShow] = useState<DetailShow>(detailShow);
  const [lookups, setLookups] = useState<LedgerReportLookups | null>(null);
  const [remembered, setRemembered] = useState<Remembered>({ recent: [], all: false });
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<LedgerReportResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const [dialogError, setDialogError] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [selectedRowKey, setSelectedRowKey] = useState<string | null>(null);
  const [selectedSummaryLedgerId, setSelectedSummaryLedgerId] = useState<number | null>(null);
  const [viewMode, setViewMode] = useState<"summary" | "lines" | "details">("lines");
  const [groupByFields, setGroupByFields] = useState<LedgerGroupFieldId[]>([]);
  const [groupByOpen, setGroupByOpen] = useState(false);
  const [totalsPlacement, setTotalsPlacement] = useState<GroupTotalsPlacement>(() => readGroupTotalsPlacement(p.userId));
  const drillOrigin = useRef<Pick<Query, "ledgerIds" | "allLedgers" | "subLedgerIds"> | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [ledgerFilter, setLedgerFilter] = useState("");
  const [dateRangeOpen, setDateRangeOpen] = useState(false);
  const [dateDraft, setDateDraft] = useState({ from: query.from, to: query.to });
  const [dateRangeError, setDateRangeError] = useState("");
  const requestNo = useRef(0), focusAfterLoad = useRef(false), resultScope = useRef(""), keyHandler = useRef<(e: KeyboardEvent) => void>();
  const barRef = useRef<HTMLDivElement>(null), scrollRef = useRef<HTMLDivElement>(null), filterButtonRef = useRef<HTMLButtonElement>(null), groupByButtonRef = useRef<HTMLButtonElement>(null), panelRef = useRef<HTMLDivElement>(null);
  const presetPeriodRef = useRef({ from: query.from, to: query.to });

  const ready = query.allLedgers || query.ledgerIds.length > 0;
  const single = !query.allLedgers && query.ledgerIds.length === 1;
  const ledgers = lookups?.ledgers ?? [];
  const ledgerById = useMemo(() => new Map(ledgers.map((l) => [l.id, l])), [ledgers]);
  const scopeKey = `${query.allLedgers ? "all" : query.ledgerIds.join(",")}|${query.subLedgerIds.join(",")}|${query.productIds.join(",")}|${query.posted}|${query.drafts}|${query.search}`;

  useEffect(() => { p.dirtyRef.current = false; }, [p.dirtyRef]);

  // Ledgers, sub-ledgers and products; then reopen the ledger (or "all ledgers") used last time on this company.
  useEffect(() => {
    let alive = true;
    ledgerReportApi.lookups(p.companyId).then((data) => {
      if (!alive) return;
      setLookups(data);
      const known = new Set(data.ledgers.map((l) => l.id)), mem = readRemembered(p.companyId), recent = mem.recent.filter((id) => known.has(id)), initialLedgerId = p.initialLedgerId;
      setRemembered({ recent, all: mem.all });
      if (initialLedgerId !== undefined && known.has(initialLedgerId)) setQuery((q) => ({ ...q, ledgerIds: [initialLedgerId], allLedgers: false }));
      else if (mem.all) setQuery((q) => ({ ...q, allLedgers: true }));
      else if (recent[0]) setQuery((q) => ({ ...q, ledgerIds: [recent[0]] }));
    }).catch((e: Error) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [p.companyId, p.initialLedgerId]);

  const remember = (scope: Pick<Query, "ledgerIds" | "allLedgers">) => {
    const one = scope.ledgerIds.length === 1 ? scope.ledgerIds[0] : undefined;
    const next: Remembered = { recent: one === undefined ? remembered.recent : [one, ...remembered.recent.filter((id) => id !== one)].slice(0, 8), all: scope.allLedgers };
    setRemembered(next);
    writeRemembered(p.companyId, next);
  };

  // Group By is computed by the server (exact subtotals over every page); the choice is sent with each request and a change restarts at page 1.
  const groupParams = useMemo(() => groupByFields.length ? { groupBy: groupByFields.join(","), monthBounds: groupByFields.includes("month") ? months.map((m) => m.from).join(",") : undefined } : {}, [groupByFields, months]);
  useEffect(() => { setPage(1); setExpanded(null); }, [groupByFields]);
  const monthLabel = useCallback((key: string) => months.find((m) => m.from === key)?.label, [months]);
  const load = useCallback(() => {
    if (!ready) return;
    if (!query.from || !query.to || query.from > query.to) { setError("Choose a valid date range."); return; }
    const current = ++requestNo.current;
    focusAfterLoad.current = true;
    setLoading(true); setError("");
    if (resultScope.current !== scopeKey) setResult(null); // another ledger or filter: do not show the old rows; a new period or page keeps them, dimmed, until the new ones arrive
    ledgerReportApi.get({ companyId: p.companyId, branchId: p.branchId, fiscalYear: p.fyCode, from: query.from, to: query.to,
      ledgerIds: query.ledgerIds.length ? query.ledgerIds.join(",") : undefined, ...filterParams(query), search: query.search.trim(), page, pageSize: PAGE_SIZE, ...groupParams })
      .then((data) => { if (current === requestNo.current) { resultScope.current = scopeKey; setResult(data); } })
      .catch((e: Error) => { if (current === requestNo.current) setError(e.message || "Could not load the ledger."); })
      .finally(() => { if (current === requestNo.current) setLoading(false); });
  }, [p.companyId, p.branchId, p.fyCode, query, page, ready, scopeKey, groupParams]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => () => { requestNo.current += 1; }, []);
  useEffect(() => {
    p.setStatus({ mode: "view", count: result?.total ?? 0, shown: result?.rows.length ?? 0,
      message: error || (loading ? "Running ledger query…" : result ? "Ledger ready" : ready ? "Loading…" : "Choose a ledger"), kind: error ? "err" : "info",
      hints: ["F4 ledger · F2 filters", "↑ ↓ move between lines · Enter opens detail · Ctrl+Enter opens the source","Balances count posted entries only"] });
  }, [result, loading, error, ready, p.setStatus]);

  // ---- toolbar ---------------------------------------------------------------------------------------------------------------
  const setPeriod = (from: string, to: string) => { presetPeriodRef.current = { from, to }; setQuery((q) => ({ ...q, from, to })); setPage(1); setExpanded(null); };
  const toggleDateRange = () => {
    if (dateRangeOpen) { setDateRangeOpen(false); return; }
    setDateDraft({ from: query.from, to: query.to }); setDateRangeError(""); setDateRangeOpen(true);
  };
  const applyDateRange = () => {
    if (!dateDraft.from || !dateDraft.to || dateDraft.from.startsWith("?") || dateDraft.to.startsWith("?")) { setDateRangeError("Enter valid start and end dates."); return; }
    if (dateDraft.from > dateDraft.to) { setDateRangeError("Start date must be on or before end date."); return; }
    if (dateDraft.from < p.fyStart || dateDraft.to > p.fyEnd) { setDateRangeError(`Choose dates within fiscal year ${p.fyCode} (${p.fyStart} to ${p.fyEnd}).`); return; }
    setQuery((q) => ({ ...q, from: dateDraft.from, to: dateDraft.to })); setPage(1); setExpanded(null); setDateRangeOpen(false);
  };
  const clearDateRange = () => { setPeriod(presetPeriodRef.current.from, presetPeriodRef.current.to); setDateRangeOpen(false); setDateRangeError(""); };
  const chooseLedger = (v: string) => {
    if (v === MULTI) return;
    drillOrigin.current = null;
    const scope = v === "" ? { ledgerIds: [], allLedgers: false } : v === ALL ? { ledgerIds: [], allLedgers: true } : { ledgerIds: [Number(v)], allLedgers: false };
    setQuery((q) => ({ ...q, ...scope, subLedgerIds: [] })); setPage(1); setExpanded(null);
    remember(scope);
  };
  const monthIdx = months.findIndex((m) => m.from === query.from && m.to === query.to);
  const monthValue = monthIdx >= 0 ? String(monthIdx) : query.from === p.fyStart && query.to === p.fyEnd ? "fy" : "custom";
  const monthOptions: ComboOption[] = [...months.map((m, i) => ({ value: String(i), label: m.label })), { value: "fy", label: "Full fiscal year" }, ...(monthValue === "custom" ? [{ value: "custom", label: "Custom range" }] : [])];
  const stepMonth = (d: number) => { const m = months[monthIdx + d]; if (m) setPeriod(m.from, m.to); };
  const focusLines = () => scrollRef.current?.focus();

  const ledgerOptions = useMemo<ComboOption[]>(() => {
    const label = (l: Ledger) => `${l.name}${l.isActive ? "" : " (inactive)"}`;
    const recent = remembered.recent.map((id) => ledgerById.get(id)).filter((l): l is Ledger => !!l);
    const rest = ledgers.filter((l) => !remembered.recent.includes(l.id));
    const ordered = [...recent, ...rest.filter((l) => l.isActive), ...rest.filter((l) => !l.isActive)]; // recent first, inactive last
    return [{ value: ALL, label: "All ledgers" }, ...(query.ledgerIds.length > 1 ? [{ value: MULTI, label: `${query.ledgerIds.length} ledgers selected` }] : []), ...ordered.map((l) => ({ value: String(l.id), label: label(l) }))];
  }, [ledgers, ledgerById, remembered.recent, query.ledgerIds.length]);
  const ledgerValue = query.allLedgers ? ALL : query.ledgerIds.length > 1 ? MULTI : query.ledgerIds.length === 1 ? String(query.ledgerIds[0]) : "";
  const subsOfLedger = useMemo(() => single ? (lookups?.subLedgers ?? []).filter((s) => s.generalLedgerId === query.ledgerIds[0]) : [], [single, lookups, query.ledgerIds]);
  const productItems = useMemo<CheckItem[]>(() => (lookups?.products ?? []).map((x) => ({ id: x.id, label: x.description, find: `${x.description} ${x.code}`.toLowerCase() })), [lookups]);
  const draftScope = draft.allLedgers || draft.ledgerIds.length !== 1; // more than one ledger in play: say which ledger each sub-ledger belongs to
  const subItems = useMemo<CheckItem[]>(() => (lookups?.subLedgers ?? []).filter((s) => draft.allLedgers || !draft.ledgerIds.length || draft.ledgerIds.includes(s.generalLedgerId))
    .map((s) => ({ id: s.id, label: draftScope ? `${s.name} · ${ledgerById.get(s.generalLedgerId)?.name ?? ""}` : s.name, find: `${s.name} ${s.code}`.toLowerCase() })), [lookups, draft.allLedgers, draft.ledgerIds, draftScope, ledgerById]);

  const activeFilters = [query.subLedgerIds.length > 0, query.productIds.length > 0, !(query.posted && !query.drafts), query.search.trim() !== ""].filter(Boolean).length;

  // ---- filter dialog (the less common criteria; everything here is applied together) ----------------------------------------
  const openFilters = () => { setDateRangeOpen(false); setDateRangeError(""); setDraft({ ...query, ledgerIds: [...query.ledgerIds] }); setDraftShow(detailShow); setDialogError(""); setLedgerFilter(""); setFiltersOpen(true); };
  const closeFilters = () => { setFiltersOpen(false); filterButtonRef.current?.focus(); };
  const updateDraft = <K extends keyof Query>(key: K, value: Query[K]) => setDraft((old) => ({ ...old, [key]: value }));
  const applyDraft = (e?: React.FormEvent) => {
    e?.preventDefault();
    setQuery({ ...draft, ledgerIds: [...draft.ledgerIds] }); setPage(1); setExpanded(null);
    setDetailShow(draftShow); try { localStorage.setItem(DETAIL_STORE, JSON.stringify(draftShow)); } catch { /* not remembered, still applied */ }
    remember({ ledgerIds: draft.ledgerIds, allLedgers: draft.allLedgers });
    closeFilters();
  };
  const clearDraftFilters = () => setDraft((old) => ({ ...old, ...defaultCriteria() }));
  const toggleIn = <T,>(list: T[], item: T, on: boolean) => on ? (list.includes(item) ? list : [...list, item]) : list.filter((x) => x !== item);
  useEffect(() => { if (filtersOpen) panelRef.current?.querySelector<HTMLInputElement>("input")?.focus(); }, [filtersOpen]);

  // ---- data to draw ----------------------------------------------------------------------------------------------------------
  const pageCount = result ? Math.max(1, Math.ceil(result.total / result.pageSize)) : 1;
  const blocks: LedgerBlock[] = useMemo(() => result ? buildBlocks({ rows: result.rows, summary: result.summary, page: result.page, pageCount, ledgerIds: query.ledgerIds }) : [], [result, pageCount, query.ledgerIds]);
  const rows = result?.rows ?? [];
  const showSub = rows.some((r) => r.subLedgerName);
  const cols = showSub ? 7 : 6;
  const summary = single && query.subLedgerIds.length === 0 ?result?.summary.find((s) => s.generalLedgerId === query.ledgerIds[0]) : undefined;
  const summaryRows = result?.summary ?? [];
  const availableGroupFields = useMemo(() => viewMode === "summary" ? LEDGER_GROUP_FIELDS.filter((f) => f.summary) : LEDGER_GROUP_FIELDS, [viewMode]);
  const activeGroupByFields = useMemo(() => groupByFields.filter((field) => availableGroupFields.some((f) => f.id === field)), [groupByFields, availableGroupFields]);
  const summaryGroupTree = useMemo(() => buildLedgerGroupTree(summaryRows, activeGroupByFields, months), [summaryRows, activeGroupByFields, months]);
  // Old rows stay on screen (dimmed) while a new request loads; only treat the rows as grouped once they match the chosen fields.
  const lineGrouped = groupByFields.length > 0 && (result?.groupBy ?? []).join(",") === groupByFields.join(",");
  const lineGroupTree = useMemo(() => lineGrouped ? buildServerGroupTree(rows, groupByFields, monthLabel) : [], [lineGrouped, rows, groupByFields, monthLabel]);
  useEffect(() => {
    const firstRow = lineGrouped ? firstLedgerGroupRow(lineGroupTree) : rows[0];
    setSelectedRowKey(firstRow ? rowKey(firstRow) : null);
    const firstSummaryRow = activeGroupByFields.length ? firstLedgerGroupRow(summaryGroupTree) : summaryRows[0];
    setSelectedSummaryLedgerId(firstSummaryRow?.generalLedgerId ?? null);
  }, [result, activeGroupByFields, lineGrouped, lineGroupTree, summaryGroupTree, rows, summaryRows]);
  const setGroupField = (field: LedgerGroupFieldId, checked: boolean) => setGroupByFields((old) => {
    if (checked) return old.includes(field) || old.length >= 3 ? old : [...old, field];
    return old.filter((x) => x !== field);
  });
  const chooseTotalsPlacement = (value: GroupTotalsPlacement) => { setTotalsPlacement(value); writeGroupTotalsPlacement(p.userId, value); };
  const moveGroupField = (field: LedgerGroupFieldId, delta: number) => setGroupByFields((old) => {
    const index = old.indexOf(field), next = index + delta;
    if (index < 0 || next < 0 || next >= old.length) return old;
    const result = [...old]; [result[index], result[next]] = [result[next], result[index]]; return result;
  });
  const rowSubtotal = (groupRows: LedgerReportRow[]) => groupRows.reduce((total, row) => {
    total.debit += minor(row.debit); total.credit += minor(row.credit); return total;
  }, { debit: 0n, credit: 0n });
  const lineSubtotal = (node: LedgerGroupNode<LedgerReportRow>) => groupTotalOf(node, result?.groupTotals) ?? { ...rowSubtotal(node.rows), count: node.rows.length };
  const summarySubtotal = (groupRows: LedgerReportResult["summary"]) => groupRows.reduce((total, row) => {
    const opening = balanceSides(row.opening), closing = balanceSides(row.closing);
    total.openingDebit += opening.debit; total.openingCredit += opening.credit;
    total.debit += minor(row.debit); total.credit += minor(row.credit);
    total.closingDebit += closing.debit; total.closingCredit += closing.credit;
    return total;
  }, { openingDebit: 0n, openingCredit: 0n, debit: 0n, credit: 0n, closingDebit: 0n, closingCredit: 0n });
  const summaryTotals = useMemo(() => summaryRows.reduce((t, s) => {
    const opening = balanceSides(s.opening), closing = balanceSides(s.closing);
    t.openingDebit += opening.debit; t.openingCredit += opening.credit;
    t.periodDebit += minor(s.debit); t.periodCredit += minor(s.credit);
    t.closingDebit += closing.debit; t.closingCredit += closing.credit;
    return t;
  }, { openingDebit: 0n, openingCredit: 0n, periodDebit: 0n, periodCredit: 0n, closingDebit: 0n, closingCredit: 0n }), [summaryRows]);
  const toggleRow = (key: string) => setExpanded((x) => x === key ? null : key);
  const onRowKey = (e: React.KeyboardEvent<HTMLElement>, key: string) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { // open the record behind the line (sales bill, purchase bill, voucher...) in its own workspace, in view mode
      e.preventDefault();
      const r = rows.find((x) => rowKey(x) === key);
      if (r) p.onOpenSource(r.sourceScreen, r.sourceId);
      return;
    }
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelectedRowKey(key); toggleRow(key); }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const all = Array.from(scrollRef.current?.querySelectorAll<HTMLElement>("[data-row]") ?? []).filter((row) => row.getClientRects().length > 0), at = all.indexOf(e.currentTarget);
      const next = all[Math.max(0, Math.min(all.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))];
      if (next) { if (next.dataset.rowKey) setSelectedRowKey(next.dataset.rowKey); next.focus(); }
    }
  };
  const onSummaryKey = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const visibleRows = Array.from(scrollRef.current?.querySelectorAll<HTMLElement>("[data-summary-row]") ?? []).filter((el) => el.getClientRects().length > 0);
    const row = e.currentTarget.closest<HTMLElement>("[data-summary-row]"), at = row ? visibleRows.indexOf(row) : -1;
    const next = visibleRows[Math.max(0, Math.min(visibleRows.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))];
    if (next) { setSelectedSummaryLedgerId(Number(next.dataset.ledgerId)); next.querySelector<HTMLButtonElement>("button[data-summary-ledger]")?.focus(); }
  };

  // Every line of the query (all pages), with the date in both calendars.
  const exportCsv = async () => {
    if (!ready || exporting) return;
    setExporting(true); setError("");
    try {
      const all: LedgerReportRow[] = [];
      for (let pg = 1; pg <= 100; pg++) {
        const r = await ledgerReportApi.get({ companyId: p.companyId, branchId: p.branchId, fiscalYear: p.fyCode, from: query.from, to: query.to,
          ledgerIds: query.ledgerIds.length ? query.ledgerIds.join(",") : undefined, ...filterParams(query), search: query.search.trim(), page: pg, pageSize: 200, ...groupParams });
        all.push(...r.rows);
        if (!r.rows.length || all.length >= r.total) break;
      }
      const head = ["Date (AD)", "Date (BS)", "Ledger", "Sub-ledger", "Voucher type", "Voucher number", "Source", "Narration", "Remarks", "Debit", "Credit", "Running balance", "Status", "Posted at", "Posted by", "Products", ...(groupByFields.length ? ["Group"] : [])];
      const body = all.map((r) => {
        const d = r.d.slice(0, 10);
        const prods = r.products.map((x) => `${x.code} ${x.description} ${x.qty} ${x.unit}${x.altQty ? `; alt ${x.altQty} ${x.altUnit}` : ""}${x.location ? `; ${x.location}` : ""}${x.batch ? `; batch ${x.batch}` : ""}${x.expiry ? `; expiry ${x.expiry}` : ""}`).join("; ");
        return [csvCell(d), csvCell(adToBs(d) ?? ""), csvCell(`${r.ledgerCode} ${r.ledgerName}`), csvCell(r.subLedgerName), csvCell(r.voucherLabel), csvCell(r.voucherNumber), csvCell(`${r.sourceLabel} ${r.sourceNumber}`), csvCell(r.narration), csvCell(r.remarks),
          csvCell(r.debit, "number"), csvCell(r.credit, "number"), csvCell(r.running, "number"), csvCell(r.posted ? "Posted" : "Draft"), csvCell(r.postedAt), csvCell(r.postedByName), csvCell(prods), ...(groupByFields.length ? [csvCell((r.groupLabels ?? []).map((l, i) => (groupByFields[i] === "month" ? monthLabel(r.groupKeys?.[i] ?? "") : undefined) ?? l).join(" / "))] : [])].join(",");
      });
      const csv = [head.map((h) => csvCell(h)).join(","), ...body].join("\r\n");
      const blob = new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }), a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `ledger-${single ? ledgerById.get(query.ledgerIds[0])?.code ?? "ledger" : "all"}-${query.from}-${query.to}.csv`;
      a.click(); URL.revokeObjectURL(a.href);
    } catch (e) { setError((e as Error).message || "Could not export the ledger."); }
    finally { setExporting(false); }
  };

  // ---- pieces ----------------------------------------------------------------------------------------------------------------
  const combo = (value: string, options: ComboOption[], fieldName: string, onChange: (v: string) => void, placeholder: string, extra?: { required?: boolean; onCommit?: () => void; disabled?: boolean }) =>
    <Combobox value={value} options={options} onChange={onChange} fieldName={fieldName} placeholder={placeholder} required={extra?.required} disabled={extra?.disabled} onCommit={extra?.onCommit} />;
  const quickPicks = (remembered.recent.length ? remembered.recent.map((id) => ledgerById.get(id)).filter((l): l is Ledger => !!l) : ledgers.filter((l) => l.isActive)).slice(0, 8);
  const lf = ledgerFilter.trim().toLowerCase(), draftLedgerList = ledgers.filter((x) => !lf || `${x.code} ${x.name}`.toLowerCase().includes(lf));
  const periodNote = monthValue === "custom" ? `${shownDate(query.from, p.calendar)} → ${shownDate(query.to, p.calendar)}` : "";
  const drillIntoLedger = (ledgerId: number) => {
    if (!drillOrigin.current) drillOrigin.current = { ledgerIds: [...query.ledgerIds], allLedgers: query.allLedgers, subLedgerIds: [...query.subLedgerIds] };
    const keepSubLedgers = query.subLedgerIds.filter((id) => lookups?.subLedgers.some((s) => s.id === id && s.generalLedgerId === ledgerId));
    setQuery((q) => ({ ...q, ledgerIds: [ledgerId], allLedgers: false, subLedgerIds: keepSubLedgers }));
    setPage(1); setExpanded(null); setViewMode("lines");
  };
  const returnToSummary = () => {
    const origin = drillOrigin.current;
    if (origin) {
      setQuery((q) => ({ ...q, ledgerIds: [...origin.ledgerIds], allLedgers: origin.allLedgers, subLedgerIds: [...origin.subLedgerIds] }));
      drillOrigin.current = null;
      setPage(1); setExpanded(null);
    }
    setViewMode("summary");
  };

  // Keyboard entry into the lines: the first visible line (Summary: the first ledger), which selects itself on focus.
  const focusFirstLine = () => {
    const root = scrollRef.current;
    if (!root) return;
    const visible = (el: Element) => el.getClientRects().length > 0;
    const first = viewMode === "summary"
      ? Array.from(root.querySelectorAll<HTMLElement>("button[data-summary-ledger]")).find(visible)
      : Array.from(root.querySelectorAll<HTMLElement>("[data-row]")).find(visible);
    first?.focus();
  };
  // After every refresh (ledger, period, page, filters) the focus lands on the first line, so ↑ ↓ work straight away.
  useEffect(() => {
    if (loading || !focusAfterLoad.current) return;
    focusAfterLoad.current = false;
    if (filtersOpen || dateRangeOpen || groupByOpen) return;
    focusFirstLine();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, result]);

  keyHandler.current = (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === "Escape") {
      if (dateRangeOpen) { e.preventDefault(); setDateRangeOpen(false); setDateRangeError(""); }
      else if (groupByOpen) { e.preventDefault(); setGroupByOpen(false); groupByButtonRef.current?.focus(); }
      else if (drillOrigin.current && viewMode !== "summary") { e.preventDefault(); returnToSummary(); }
      return;
    }
    // ↑ ↓ with nothing focused (or only the scroll area) enter the lines instead of doing nothing.
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !filtersOpen && !dateRangeOpen && !groupByOpen && (e.target === document.body || e.target === scrollRef.current)) { e.preventDefault(); focusFirstLine(); return; }
    if (e.key === "F2") { e.preventDefault(); if (filtersOpen) closeFilters(); else openFilters(); }
    if (e.key === "F4" && !filtersOpen) { e.preventDefault(); barRef.current?.querySelector<HTMLInputElement>('[data-field="ledger-picker"]')?.focus(); }
  };
  useEffect(() => { const h = (e: KeyboardEvent) => keyHandler.current?.(e); window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h); }, []);

  const lineRow = (r: LedgerReportRow) => {
    const key = rowKey(r), tag = statusTag(r), open = viewMode === "details" || expanded === key, selected = selectedRowKey === key, ref = voucherRef(r);
    return (
      <Fragment key={key}>
        <tr data-row data-row-key={key} data-selected={selected} aria-selected={selected} tabIndex={0} className={`cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cobalt-600 ${selected ? "bg-cobalt-100/80 shadow-[inset_3px_0_0_#3154d4]" : `hover:bg-cobalt-50/70 focus:bg-cobalt-50 ${r.posted ? "" : "bg-amber-50/30"}`}`} onFocus={() => setSelectedRowKey(key)} onClick={() => { setSelectedRowKey(key); toggleRow(key); }} onKeyDown={(e) => onRowKey(e, key)} aria-expanded={open} aria-label={`${ref}, ${r.ledgerName}, ${r.posted ? "posted" : "draft"}; press Enter for details`}>
          <td className={`${td} w-6 pr-0 text-slate-400`}>{open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</td>
          <td className={`${td} whitespace-nowrap tabular-nums`}>{shownDate(r.d.slice(0, 10), p.calendar)}</td>
          <td className={`${td} w-full whitespace-nowrap`} title={particulars(r)}><span className="font-semibold text-cobalt-800">{ref}</span>{tag && <span className={`ml-1.5 rounded px-1 text-[10px] font-semibold ring-1 ring-inset ${tag.cls}`}>{tag.text}</span>}</td>
          {showSub && <td className={`${td} whitespace-nowrap text-slate-600`}>{r.subLedgerName ?? ""}</td>}
          <td className={`${td} whitespace-nowrap text-right tabular-nums ${Number(r.debit) ? "text-slate-900" : "text-slate-300"}`}>{Number(r.debit) ? amount(r.debit) : "—"}</td>
          <td className={`${td} whitespace-nowrap text-right tabular-nums ${Number(r.credit) ? "text-slate-900" : "text-slate-300"}`}>{Number(r.credit) ? amount(r.credit) : "—"}</td>
          <td className={`${td} whitespace-nowrap text-right font-medium tabular-nums`}>{balanceText(r.running)}</td>
        </tr>
        {open && <tr className="border-b border-slate-200 bg-slate-50"><td colSpan={cols} className="px-10 py-3"><RowDetail r={r} show={detailShow} /></td></tr>}
      </Fragment>
    );
  };
  const summaryLedgerRow = (s: LedgerReportResult["summary"][number]) => {
    const opening = balanceSides(s.opening), closing = balanceSides(s.closing), selected = selectedSummaryLedgerId === s.generalLedgerId;
    return <tr key={s.generalLedgerId} data-summary-row data-ledger-id={s.generalLedgerId} data-selected={selected} aria-selected={selected} className={selected ? "bg-cobalt-100/80 shadow-[inset_3px_0_0_#3154d4]" : ""} onClick={() => setSelectedSummaryLedgerId(s.generalLedgerId)}>
      <td className={`${td} whitespace-nowrap`}><button data-summary-ledger type="button" className="text-left hover:text-cobalt-800 hover:underline focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cobalt-600" onFocus={() => setSelectedSummaryLedgerId(s.generalLedgerId)} onKeyDown={onSummaryKey} onClick={() => drillIntoLedger(s.generalLedgerId)} aria-label={`View lines for ${s.name} (${s.code})`}><span className="font-medium text-slate-800">{s.name}</span><span className="ml-2 font-mono text-[11px] text-slate-500">{s.code}</span></button></td>
      {[opening.debit, opening.credit, minor(s.debit), minor(s.credit), closing.debit, closing.credit].map((v, i) => <td key={i} className={`${td} whitespace-nowrap text-right tabular-nums`}>{v ? fmtMinor(v) : "—"}</td>)}
    </tr>;
  };
  const renderSummaryGroupRows = (nodes: LedgerGroupNode<LedgerReportResult["summary"][number]>[], prefix = ""): React.ReactNode[] => nodes.flatMap((node, i) => {
    const key = `${prefix}${node.field}-${i}-${node.label}`, totals = summarySubtotal(node.rows);
    const groupHeader = <tr key={`${key}-header`} data-tone={`g${Math.min(node.depth + 1, 4)}`} className="bg-cobalt-50/70 text-slate-700"><td colSpan={7} className={`${td} font-semibold`} style={{ paddingLeft: `${12 + node.depth * 16}px` }}>{LEDGER_GROUP_FIELDS.find((f) => f.id === node.field)?.label}: {node.label}<span className="ml-2 text-[10px] font-normal text-slate-500">{node.rows.length} ledgers</span></td></tr>;
    const subtotal = <tr key={`${key}-subtotal`} data-tone="sub" className="bg-slate-50 font-semibold text-slate-800"><td className={`${td} border-t border-slate-200`} style={{ paddingLeft: `${18 + node.depth * 16}px` }}>Subtotal</td>{[totals.openingDebit, totals.openingCredit, totals.debit, totals.credit, totals.closingDebit, totals.closingCredit].map((value, col) => <td key={col} className={`${td} border-t border-slate-200 whitespace-nowrap text-right tabular-nums`}>{value ? fmtMinor(value) : "—"}</td>)}</tr>;
    const body = node.children.length ? renderSummaryGroupRows(node.children, `${key}/`) : node.rows.map(summaryLedgerRow);
    return totalsPlacement === "above" ? [groupHeader, subtotal, ...body] : [groupHeader, ...body, subtotal];
  });
  const renderSummaryMobileGroups = (nodes: LedgerGroupNode<LedgerReportResult["summary"][number]>[], prefix = ""): React.ReactNode[] => nodes.flatMap((node, i) => {
    const key = `${prefix}${node.field}-${i}-${node.label}`, totals = summarySubtotal(node.rows);
    const values = [totals.openingDebit, totals.openingCredit, totals.debit, totals.credit, totals.closingDebit, totals.closingCredit];
    const body = node.children.length ? renderSummaryMobileGroups(node.children, `${key}/`) : node.rows.map((s) => {
      const opening = balanceSides(s.opening), closing = balanceSides(s.closing), amounts = [opening.debit, opening.credit, minor(s.debit), minor(s.credit), closing.debit, closing.credit], selected = selectedSummaryLedgerId === s.generalLedgerId;
      return <article key={s.generalLedgerId} data-summary-row data-ledger-id={s.generalLedgerId} data-selected={selected} aria-selected={selected} className={`rounded-lg border p-2.5 ${selected ? "border-cobalt-500 bg-cobalt-50 ring-1 ring-cobalt-300" : "border-slate-200 bg-white"}`}>
        <h2 className="truncate text-[12px] font-semibold text-slate-800"><button data-summary-ledger type="button" className="text-left hover:text-cobalt-800 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cobalt-600" onFocus={() => setSelectedSummaryLedgerId(s.generalLedgerId)} onKeyDown={onSummaryKey} onClick={() => drillIntoLedger(s.generalLedgerId)} aria-label={`View lines for ${s.name} (${s.code})`}>{s.name}<span className="ml-1.5 font-mono text-[11px] font-normal text-slate-500">{s.code}</span></button></h2>
        <div className="mt-2 grid grid-cols-3 gap-x-2 gap-y-1.5 border-t border-slate-100 pt-2 text-[11px]">{["Opening Dr", "Opening Cr", "Period Dr", "Period Cr", "Closing Dr", "Closing Cr"].map((label, at) => <div key={label}><div className="text-slate-400">{label}</div><b className="tabular-nums">{amounts[at] ? fmtMinor(amounts[at]) : "—"}</b></div>)}</div>
      </article>;
    });
    const subtotal = <div key={`${key}-subtotal`} className="grid grid-cols-3 gap-1 border-t border-slate-200 pt-1 text-[9px] text-slate-500">{["Opening Dr", "Opening Cr", "Period Dr", "Period Cr", "Closing Dr", "Closing Cr"].map((label, at) => <div key={label}>{label}: <b className="text-slate-700">{values[at] ? fmtMinor(values[at]) : "—"}</b></div>)}</div>;
    return [<section key={key} className="space-y-2 rounded-lg border border-cobalt-100 bg-cobalt-50/40 p-2"><h3 className="text-[12px] font-semibold text-slate-700">{LEDGER_GROUP_FIELDS.find((f) => f.id === node.field)?.label}: {node.label}</h3>{totalsPlacement === "above" && subtotal}{body}{totalsPlacement === "below" && subtotal}</section>];
  });
  const renderLineGroupRows = (nodes: LedgerGroupNode<LedgerReportRow>[], prefix = ""): React.ReactNode[] => nodes.flatMap((node, i) => {
    const key = `${prefix}${node.field}-${i}-${node.label}`, totals = lineSubtotal(node);
    const header = <tr key={`${key}-header`} data-tone={`g${Math.min(node.depth + 1, 4)}`} className="bg-cobalt-50/70"><td colSpan={cols} className={`${td} font-semibold text-slate-700`} style={{ paddingLeft: `${12 + node.depth * 16}px` }}>{LEDGER_GROUP_FIELDS.find((f) => f.id === node.field)?.label}: {node.label}<span className="ml-2 text-[10px] font-normal text-slate-500">{node.rows.length} rows on this page</span></td></tr>;
    const body = node.children.length ? renderLineGroupRows(node.children, `${key}/`) : node.rows.map(lineRow);
    const subtotal = <tr key={`${key}-subtotal`} data-tone="sub" className="bg-slate-50 font-semibold text-slate-800"><td colSpan={cols - 3} className={`${td} border-t border-slate-200`} style={{ paddingLeft: `${18 + node.depth * 16}px` }}>Subtotal · {totals.count} rows{totals.count > node.rows.length ? ` (${node.rows.length} on this page)` : ""}</td><td className={`${td} border-t border-slate-200 text-right tabular-nums`}>{fmtMinor(totals.debit)}</td><td className={`${td} border-t border-slate-200 text-right tabular-nums`}>{fmtMinor(totals.credit)}</td><td className={`${td} border-t border-slate-200 text-right tabular-nums`}>{balanceOf(totals.debit - totals.credit)}</td></tr>;
    return totalsPlacement === "above" ? [header, subtotal, ...body] : [header, ...body, subtotal];
  });
  const renderLineMobileGroups = (nodes: LedgerGroupNode<LedgerReportRow>[], prefix = ""): React.ReactNode[] => nodes.flatMap((node, i) => {
    const key = `${prefix}${node.field}-${i}-${node.label}`, totals = lineSubtotal(node), body = node.children.length ? renderLineMobileGroups(node.children, `${key}/`) : node.rows.map((r) => {
      const rowKeyValue = rowKey(r), tag = statusTag(r), open = viewMode === "details" || expanded === rowKeyValue, selected = selectedRowKey === rowKeyValue;
      return <article key={rowKeyValue} aria-selected={selected} className={`overflow-hidden rounded-lg border ${selected ? "border-cobalt-500 bg-cobalt-50 ring-1 ring-cobalt-300" : "border-slate-200 bg-white"}`}>
        <button data-row data-row-key={rowKeyValue} type="button" className="block w-full p-2.5 text-left" onFocus={() => setSelectedRowKey(rowKeyValue)} onClick={() => { setSelectedRowKey(rowKeyValue); toggleRow(rowKeyValue); }} onKeyDown={(e) => onRowKey(e, rowKeyValue)} aria-expanded={open}>
          <div className="flex items-center justify-between gap-2"><span className="text-[11px] tabular-nums text-slate-500">{shownDate(r.d.slice(0, 10), p.calendar)}</span><span className="text-[13px] font-semibold text-cobalt-800">{voucherRef(r)}{tag && <span className={`ml-1.5 rounded px-1 text-[10px] font-semibold ring-1 ring-inset ${tag.cls}`}>{tag.text}</span>}</span></div>
          <div className="mt-0.5 truncate text-[12px] text-slate-700">{particulars(r)}{r.subLedgerName ? ` · ${r.subLedgerName}` : ""}</div>
          <div className="mt-1.5 grid grid-cols-3 gap-2 border-t border-slate-100 pt-1.5 text-[11px]"><div><div className="text-slate-400">Debit</div><b className="tabular-nums">{Number(r.debit) ? amount(r.debit) : "—"}</b></div><div><div className="text-slate-400">Credit</div><b className="tabular-nums">{Number(r.credit) ? amount(r.credit) : "—"}</b></div><div className="text-right"><div className="text-slate-400">Balance</div><b className="tabular-nums">{balanceText(r.running)}</b></div></div>
        </button>
        {open && <div className="border-t border-slate-200 bg-slate-50 p-3"><RowDetail r={r} show={detailShow} /></div>}
      </article>;
    });
    const subtotal = <div key={`${key}-subtotal`} className="flex justify-between border-t border-slate-200 pt-1 text-[10px] text-slate-500"><span>Subtotal</span><span className="tabular-nums">Dr {amount(fmtMinor(totals.debit))} · Cr {amount(fmtMinor(totals.credit))} · Net {balanceOf(totals.debit - totals.credit)}</span></div>;
    return [<section key={key} className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/60 p-2"><h3 className="text-[12px] font-semibold text-slate-700">{LEDGER_GROUP_FIELDS.find((f) => f.id === node.field)?.label}: {node.label}<span className="ml-2 text-[10px] font-normal text-slate-500">{totals.count} rows{totals.count > node.rows.length ? ` · ${node.rows.length} on this page` : ""}</span></h3>{totalsPlacement === "above" && subtotal}{body}{totalsPlacement === "below" && subtotal}</section>];
  });
  const edgeTitle = "Posted entries of this ledger for the whole period, whatever filters are set";

  return (
    <section className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-white">
      <div ref={barRef} className="lr-bar flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-slate-200 bg-white px-3 py-1" role="toolbar" aria-label="Ledger report controls">
        <div className="w-full min-w-[12rem] sm:w-[17rem]">{combo(ledgerValue, ledgerOptions, "ledger-picker", chooseLedger, lookups ? "Select ledger — type code or name" : "Loading ledgers…", { onCommit: focusLines, disabled: !lookups })}</div>
        {subsOfLedger.length > 0 && <div className="w-full sm:w-[12rem]">{combo(query.subLedgerIds.length > 1 ? MULTI : query.subLedgerIds.length === 1 ? String(query.subLedgerIds[0]) : "", [{ value: "", label: "All sub-ledgers" }, ...(query.subLedgerIds.length > 1 ? [{ value: MULTI, label: `${query.subLedgerIds.length} sub-ledgers selected` }] : []), ...subsOfLedger.map((s) => ({ value: String(s.id), label: s.name }))], "ledger-sub-ledger", (v) => { if (v === MULTI) return; setQuery((q) => ({ ...q, subLedgerIds: v ? [Number(v)] : [] })); setPage(1); setExpanded(null); }, "All sub-ledgers", { onCommit: focusLines })}</div>}
        <div className="flex items-center gap-1">
          <button type="button" className="btn px-1.5" onClick={() => stepMonth(-1)} disabled={monthIdx <= 0} aria-label="Previous month" title="Previous month"><ChevronLeft size={14} /></button>
          <div className="w-[9.5rem]" title={`${shownDate(query.from, p.calendar)} → ${shownDate(query.to, p.calendar)}`}>{combo(monthValue, monthOptions, "ledger-month", (v) => { if (v === "fy") setPeriod(p.fyStart, p.fyEnd); else if (v !== "custom") { const m = months[Number(v)]; if (m) setPeriod(m.from, m.to); } }, "Choose month", { required: true, onCommit: focusLines })}</div>
          <button type="button" className="btn px-1.5" onClick={() => stepMonth(1)} disabled={monthIdx < 0 || monthIdx >= months.length - 1} aria-label="Next month" title="Next month"><ChevronRight size={14} /></button>
          <div className="relative flex items-center gap-1">
            <button type="button" className={`btn px-2 ${dateRangeOpen ? "border-cobalt-500 text-cobalt-800" : ""}`} onClick={toggleDateRange} aria-haspopup="dialog" aria-expanded={dateRangeOpen} aria-label="Change date range" title="Choose a custom date range"><CalendarDays size={14} /></button>
            {monthValue === "custom" && <button type="button" className="btn px-1.5 text-rose-600 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700" onClick={clearDateRange} aria-label="Clear custom date range" title="Clear custom date range and return to the previous period selection"><X size={14} /></button>}
            {dateRangeOpen && <div role="dialog" aria-label="Custom date range" className="absolute left-0 top-full z-50 mt-1 w-[min(22rem,calc(100vw-1.5rem))] rounded-lg border border-slate-300 bg-white p-3 shadow-xl" onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); setDateRangeOpen(false); setDateRangeError(""); } if (e.key === "Enter" && e.target instanceof HTMLInputElement) { e.preventDefault(); applyDateRange(); } }}>
              <div className="mb-2 flex items-center justify-between gap-2"><h2 className="text-[12px] font-semibold text-slate-800">Custom date range</h2><button type="button" className="rounded p-1 text-slate-500 hover:bg-slate-100" onClick={() => { setDateRangeOpen(false); setDateRangeError(""); }} aria-label="Close date range"><X size={14} /></button></div>
              <div className="grid grid-cols-2 gap-2"><label className="block text-[11px] font-medium text-slate-500">From ({p.calendar})<DateInput fieldName="From date" value={dateDraft.from} onChange={(from) => { setDateDraft((d) => ({ ...d, from })); setDateRangeError(""); }} calendar={p.calendar} hasError={dateDraft.from.startsWith("?")} onBlurField={() => { if (!dateDraft.from || dateDraft.from.startsWith("?")) setDateRangeError("Enter a valid start date."); }} /></label><label className="block text-[11px] font-medium text-slate-500">To ({p.calendar})<DateInput fieldName="To date" value={dateDraft.to} onChange={(to) => { setDateDraft((d) => ({ ...d, to })); setDateRangeError(""); }} calendar={p.calendar} hasError={dateDraft.to.startsWith("?")} onBlurField={() => { if (!dateDraft.to || dateDraft.to.startsWith("?")) setDateRangeError("Enter a valid end date."); }} /></label></div>
              {dateRangeError && <p role="alert" className="mt-2 text-[11px] text-rose-700">{dateRangeError}</p>}
              <div className="mt-3 flex justify-end gap-2"><button type="button" className="btn" onClick={() => { setDateRangeOpen(false); setDateRangeError(""); }}>Cancel</button><button type="button" className="btn btn-primary" onClick={applyDateRange}>Apply</button></div>
            </div>}
          </div>
        </div>
        {periodNote && <span className="text-[11px] tabular-nums text-slate-500">{periodNote}</span>}
        <div className="inline-flex rounded-md border border-slate-300 bg-slate-50 p-0.5" role="group" aria-label="Ledger report view">
          {(["summary", "lines", "details"] as const).map((mode) => <button key={mode} type="button" className={`rounded px-2 py-1 text-[12px] font-medium transition-colors ${viewMode === mode ? "bg-white text-cobalt-800 shadow-sm ring-1 ring-slate-200" : "text-slate-600 hover:text-slate-900"}`} onClick={() => { if (mode === "summary") returnToSummary(); else { setViewMode(mode); setExpanded(null); } }} aria-pressed={viewMode === mode}>{mode[0].toUpperCase() + mode.slice(1)}</button>)}
        </div>
        {drillOrigin.current && viewMode !== "summary" && <button type="button" className="btn" onClick={returnToSummary} title="Return to the previous summary selection"><ArrowLeft size={13} /> Back to Summary</button>}
        <button ref={filterButtonRef} type="button" className="btn" onClick={openFilters} aria-haspopup="dialog" aria-expanded={filtersOpen}><Filter size={13} /> Filters{activeFilters > 0 && <span className="lg-count">{activeFilters}</span>}<kbd className="kbd hidden 2xl:inline">F2</kbd></button>
        <div className="relative">
          <button ref={groupByButtonRef} type="button" className={`btn ${groupByOpen ? "border-cobalt-500 text-cobalt-800" : ""}`} onClick={() => setGroupByOpen((open) => !open)} aria-haspopup="dialog" aria-expanded={groupByOpen} title="Arrange report rows into up to three nested groups"><ListTree size={13} /> Group By{groupByFields.length > 0 && <span className="lg-count">{groupByFields.length}</span>}</button>
          {groupByOpen && <div role="dialog" aria-label="Group By fields" className="absolute right-0 top-full z-50 mt-1 w-[min(22rem,calc(100vw-1.5rem))] rounded-lg border border-slate-300 bg-white p-3 shadow-xl" onMouseDown={(e) => { if (e.target === e.currentTarget) setGroupByOpen(false); }}>
            <div className="flex items-start gap-2"><div className="min-w-0 flex-1"><h2 className="text-[12px] font-semibold text-slate-800">Group report rows</h2><p className="mt-0.5 text-[10px] text-slate-500">Select up to 3 levels. Their order sets the hierarchy.</p></div><button type="button" className="rounded p-1 text-slate-500 hover:bg-slate-100" onClick={() => setGroupByOpen(false)} aria-label="Close Group By"><X size={14} /></button></div>
            {groupByFields.length > 0 && <div className="mt-2 space-y-1 rounded-md bg-slate-50 p-2"><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Group order</p>{groupByFields.map((field, index) => <div key={field} className="flex items-center gap-2 text-[11px]"><span className="w-4 text-right text-slate-400">{index + 1}</span><span className="min-w-0 flex-1 truncate">{LEDGER_GROUP_FIELDS.find((f) => f.id === field)?.label}</span><button type="button" className="btn px-1 py-0.5" disabled={index === 0} onClick={() => moveGroupField(field, -1)} aria-label={`Move ${LEDGER_GROUP_FIELDS.find((f) => f.id === field)?.label} up`}><ArrowUp size={12} /></button><button type="button" className="btn px-1 py-0.5" disabled={index === groupByFields.length - 1} onClick={() => moveGroupField(field, 1)} aria-label={`Move ${LEDGER_GROUP_FIELDS.find((f) => f.id === field)?.label} down`}><ArrowDown size={12} /></button></div>)}</div>}
            <div className="mt-2 max-h-64 space-y-0.5 overflow-y-auto">{LEDGER_GROUP_FIELDS.map((field) => {
              const checked = groupByFields.includes(field.id);
              return <label key={field.id} className={`flex items-center gap-2 rounded px-1.5 py-1.5 text-[11px] ${!checked && groupByFields.length >= 3 ? "text-slate-400" : "hover:bg-slate-50"}`}><input type="checkbox" checked={checked} disabled={!checked && groupByFields.length >= 3} onChange={(e) => setGroupField(field.id, e.target.checked)} className="h-3.5 w-3.5 accent-cobalt-700" /><span className="min-w-0 flex-1">{field.label}</span><span className="shrink-0 text-[9px] text-slate-400">{field.summary ? "Summary + Lines" : "Lines/Details"}</span></label>;
            })}</div>
            {viewMode === "summary" && groupByFields.some((field) => !LEDGER_GROUP_FIELDS.find((f) => f.id === field)?.summary) && <p className="mt-2 rounded bg-amber-50 px-2 py-1.5 text-[10px] text-amber-800">Transaction-level groups are retained but take effect in Lines/Details only. Summary totals are not allocated to transaction categories.</p>}
            <fieldset className="mt-2 border-t border-slate-100 pt-2"><legend className="text-[11px] font-semibold text-slate-700">Group totals placement</legend><div className="mt-1 flex gap-4 text-[11px]"><label className="flex items-center gap-1.5"><input type="radio" name="ledger-group-totals-placement" checked={totalsPlacement === "below"} onChange={() => chooseTotalsPlacement("below")} className="accent-cobalt-700" />Below each group</label><label className="flex items-center gap-1.5"><input type="radio" name="ledger-group-totals-placement" checked={totalsPlacement === "above"} onChange={() => chooseTotalsPlacement("above")} className="accent-cobalt-700" />Above each group</label></div></fieldset>
            <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2"><span className="text-[10px] text-slate-400">Unassigned values stay visible.</span><button type="button" className="text-[11px] font-medium text-cobalt-700 hover:underline" onClick={() => setGroupByFields([])}>Clear grouping</button></div>
          </div>}
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          {summary && <span className="lg-chip" title={`Opening ${balanceText(summary.opening)} · Debit ${amount(summary.debit)} · Credit ${amount(summary.credit)}`}>Closing <b className="tabular-nums">{balanceText(summary.closing)}</b></span>}
          {pageCount > 1 && <div className="flex items-center gap-1 text-[12px] text-slate-600"><button type="button" className="btn px-1.5" disabled={page <= 1 || loading} onClick={() => setPage((x) => Math.max(1, x - 1))} aria-label="Previous page"><ChevronLeft size={14} /></button><span className="tabular-nums" title={`${result?.total.toLocaleString()} lines`}>{page} / {pageCount}</span><button type="button" className="btn px-1.5" disabled={page >= pageCount || loading} onClick={() => setPage((x) => x + 1)} aria-label="Next page"><ChevronRight size={14} /></button></div>}
          <button type="button" className="btn px-1.5" onClick={load} disabled={loading || !ready} aria-label="Refresh" title="Refresh"><RefreshCw size={13} className={loading ? "animate-spin" : ""} /></button>
          <button type="button" className="btn" onClick={exportCsv} disabled={!ready || exporting || !result?.total} title="Download every line of this query as CSV"><Download size={13} /> {exporting ? "Exporting…" : "CSV"}</button>
        </div>
      </div>

      {filtersOpen && (
        <div className="fixed inset-0 z-[100] bg-slate-950/25 p-2 sm:p-6" onMouseDown={(e) => { if (e.target === e.currentTarget) closeFilters(); }}>
          <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby="ledger-query-title" className="mx-auto flex max-h-[calc(100vh-1rem)] w-full max-w-[920px] flex-col overflow-hidden rounded-xl border border-slate-300 bg-slate-50 shadow-2xl sm:mt-6 sm:max-h-[calc(100vh-3rem)]" onKeyDown={(e) => {
            if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeFilters(); }
            if (e.key === "Tab") { const focusable = Array.from(panelRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])') ?? []); const first = focusable[0], last = focusable[focusable.length - 1]; if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); } }
            if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement) && !(e.target instanceof HTMLInputElement && e.target.type === "checkbox")) { e.preventDefault(); applyDraft(); }
          }}>
            <header className="flex shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-4 py-2.5"><div className="min-w-0 flex-1"><h2 id="ledger-query-title" className="font-semibold text-slate-900">More filters</h2><p className="text-[11px] text-slate-500">Ledger and period are in the bar above. Use this for several ledgers or other criteria.</p></div><button type="button" className="btn px-2" onClick={closeFilters} aria-label="Close filters"><X size={15} /></button></header>
            <form className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4" onSubmit={applyDraft}>
              {dialogError && <div role="alert" className="mb-3 rounded border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700">{dialogError}</div>}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <fieldset className="rounded-lg border border-slate-200 bg-white p-3">
                  <legend className="sr-only">Ledgers</legend>
                  <div className="mb-2 flex items-center gap-3 text-[12px]"><span className="font-semibold text-slate-800">Ledgers</span><button type="button" className="text-cobalt-700 hover:underline" onClick={() => setDraft((old) => ({ ...old, allLedgers: false, ledgerIds: ledgers.filter((x) => x.isActive).map((x) => x.id) }))}>All active</button><button type="button" className="text-cobalt-700 hover:underline" onClick={() => setDraft((old) => ({ ...old, allLedgers: false, ledgerIds: [], subLedgerIds: [] }))}>Clear</button><span className="ml-auto text-slate-400">{draft.allLedgers ? "All ledgers" : draft.ledgerIds.length ? `${draft.ledgerIds.length} selected` : "None selected"}</span></div>
                  <label className="mb-2 flex items-center gap-2 rounded border border-slate-300 bg-white px-2 py-1"><Search size={13} className="text-slate-400" /><input value={ledgerFilter} onChange={(e) => setLedgerFilter(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); const hit = draftLedgerList[0]; if (hit) { setDraft((old) => old.ledgerIds.includes(hit.id) ? old : { ...old, allLedgers: false, subLedgerIds: [], ledgerIds: [...old.ledgerIds, hit.id] }); setLedgerFilter(""); } } }} placeholder="Find a ledger by code or name, Enter to tick the first match…" className="w-full bg-transparent text-[12px] outline-none" /></label>
                  <div className="max-h-64 space-y-0.5 overflow-y-auto">
                    <label className="flex items-center gap-2 rounded px-1 py-1 text-[12px] font-medium hover:bg-slate-50"><input type="checkbox" checked={draft.allLedgers} onChange={(e) => setDraft((old) => ({ ...old, allLedgers: e.target.checked, ledgerIds: e.target.checked ? [] : old.ledgerIds, subLedgerIds: [] }))} className="h-4 w-4 accent-cobalt-700" /> All ledgers</label>
                    {draftLedgerList.map((x) => <label key={x.id} className={`flex items-center gap-2 rounded px-1 py-1 text-[12px] hover:bg-slate-50 ${x.isActive ? "" : "text-slate-400"}`}><input type="checkbox" checked={draft.ledgerIds.includes(x.id)} onChange={(e) => setDraft((old) => ({ ...old, allLedgers: false, subLedgerIds: [], ledgerIds: e.target.checked ? [...old.ledgerIds, x.id] : old.ledgerIds.filter((id) => id !== x.id) }))} className="h-4 w-4 accent-cobalt-700" /><span className="truncate">{x.name}{x.isActive ? "" : " (inactive)"}</span><span className="font-mono text-[11px] text-slate-500">{x.code}</span></label>)}
                    {draftLedgerList.length === 0 && <p className="px-1 py-2 text-[12px] text-slate-500">No ledger matches “{ledgerFilter}”.</p>}
                  </div>
                </fieldset>
                <fieldset className="space-y-2.5 rounded-lg border border-slate-200 bg-white p-3">
                  <legend className="sr-only">Other criteria</legend>
                  <div className="flex items-center text-[12px]"><span className="font-semibold text-slate-800">Other criteria</span><button type="button" className="ml-auto text-cobalt-700 hover:underline" onClick={clearDraftFilters}>Clear these</button></div>
                  <div>
                    <div className="mb-1 text-[11px] font-medium text-slate-500">Status</div>
                    <div className="flex gap-4">
                      <label className="flex items-center gap-2 rounded px-1 py-0.5 text-[12px] hover:bg-slate-50"><input type="checkbox" checked={draft.posted} disabled={draft.posted && !draft.drafts} onChange={(e) => updateDraft("posted", e.target.checked)} className="h-4 w-4 accent-cobalt-700" /> Posted</label>
                      <label className="flex items-center gap-2 rounded px-1 py-0.5 text-[12px] hover:bg-slate-50"><input type="checkbox" checked={draft.drafts} disabled={draft.drafts && !draft.posted} onChange={(e) => updateDraft("drafts", e.target.checked)} className="h-4 w-4 accent-cobalt-700" /> Drafts</label>
                    </div>
                  </div>
                  <label className="block text-[11px] font-medium text-slate-500">Search<span className="mt-0.5 flex items-center gap-2 rounded border border-slate-300 bg-white px-2 py-1.5"><Search size={14} className="text-slate-400" /><input value={draft.search} onChange={(e) => updateDraft("search", e.target.value)} placeholder="Voucher, narration, remarks, ledger or product…" className="w-full bg-transparent text-[12px] outline-none" /></span></label>
                </fieldset>
                <CheckList title="Sub-ledgers" items={subItems} selected={draft.subLedgerIds} onChange={(ids) => updateDraft("subLedgerIds", ids)} placeholder="Find a sub-ledger by name or code, Enter to tick the first match…" emptyText="No sub-ledgers for the chosen ledgers." />
                <CheckList title="Products" items={productItems} selected={draft.productIds} onChange={(ids) => updateDraft("productIds", ids)} placeholder="Find a product by name or code, Enter to tick the first match…" emptyText="No products yet." />
                <fieldset className="rounded-lg border border-slate-200 bg-white p-3 sm:col-span-2">
                  <legend className="sr-only">Show in Details</legend>
                  <div className="mb-2 flex items-center gap-3 text-[12px]"><span className="font-semibold text-slate-800">Show in Details</span><button type="button" className="text-cobalt-700 hover:underline" onClick={() => setDraftShow(detailShowAll())}>All</button><button type="button" className="text-cobalt-700 hover:underline" onClick={() => setDraftShow(detailShowAll(false))}>None</button><span className="ml-auto text-slate-400">What the opened line of the report shows</span></div>
                  <div className="grid gap-x-6 gap-y-2 sm:grid-cols-3">{DETAIL_GROUPS.map((g) => <div key={g.title}>
                    <div className="mb-1 text-[11px] font-medium text-slate-500">{g.title}</div>
                    {g.fields.map((f) => <label key={f.key} className="flex items-center gap-2 rounded px-1 py-0.5 text-[12px] hover:bg-slate-50"><input type="checkbox" checked={draftShow[f.key as DetailKey]} onChange={(e) => setDraftShow((old) => ({ ...old, [f.key]: e.target.checked }))} className="h-4 w-4 accent-cobalt-700" /><span>{f.label}</span></label>)}
                  </div>)}</div>
                </fieldset>
              </div>
            </form>
            <footer className="flex shrink-0 flex-wrap items-center gap-2 border-t border-slate-200 bg-white px-3 py-3 sm:px-4"><span className="mr-auto text-[11px] text-slate-500">Tab to move · Enter to apply · Esc to close</span><button type="button" className="btn" onClick={closeFilters}>Cancel</button><button type="button" className="btn btn-primary" onClick={() => applyDraft()}>Apply <kbd className="kbd ml-1">Enter</kbd></button></footer>
          </div>
        </div>
      )}

      <div className="relative min-h-0 flex-1">
        {loading && <div className="absolute inset-x-0 top-0 z-20 h-0.5 animate-pulse bg-cobalt-600" role="progressbar" aria-label="Loading ledger" />}
        <div ref={scrollRef} tabIndex={-1} className="lg-scroll h-full overflow-auto focus:outline-none" aria-busy={loading}>
          {error && <div role="alert" className="m-4 flex items-center gap-3 rounded border border-rose-200 bg-rose-50 p-3 text-[13px] text-rose-700"><span className="min-w-0 flex-1">{error}</span>{ready && <button type="button" className="btn shrink-0" onClick={load}>Try again</button>}</div>}
          {!lookups && !error ? <p className="px-5 py-10 text-[13px] text-slate-500">Loading ledgers…</p>
            : lookups && ledgers.length === 0 ? <div className="px-5 py-14 text-center"><p className="text-[14px] font-medium text-slate-700">No ledgers yet</p><p className="mt-1 text-[12px] text-slate-500">Create a general ledger under Masters, then come back to see its statement.</p></div>
            : lookups && !ready ? (
              <div className="mx-auto max-w-[640px] px-5 py-12 text-center">
                <p className="text-[15px] font-semibold text-slate-800">Choose a ledger to open its statement</p>
                <p className="mt-1 text-[12px] text-slate-500">Type a code or name in the box above (<kbd className="kbd">F4</kbd>), or start from one of these.</p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {quickPicks.map((l) => <button key={l.id} type="button" className="btn max-w-full min-w-0" onClick={() => chooseLedger(String(l.id))}><span className="truncate">{l.name}</span><span className="shrink-0 font-mono text-[11px] text-slate-500">{l.code}</span></button>)}
                  <button type="button" className="btn" onClick={() => chooseLedger(ALL)}>All ledgers</button>
                </div>
              </div>
            ) : ready && !result && !error ? <p className="px-5 py-10 text-[13px] text-slate-500">Running ledger query…</p>
            : ready && result && blocks.length === 0 && viewMode !== "summary" ? (
              <div className="px-5 py-14 text-center">
                <p className="text-[14px] font-medium text-slate-700">No transactions match</p>
                <p className="mt-1 text-[12px] text-slate-500">{monthValue === "fy" ? "Nothing in this fiscal year for the chosen ledger and filters." : "Nothing in this period for the chosen ledger and filters."}</p>
                <div className="mt-3 flex justify-center gap-2">{monthValue !== "fy" && <button type="button" className="btn" onClick={() => setPeriod(p.fyStart, p.fyEnd)}>Show full fiscal year</button>}<button type="button" className="btn" onClick={openFilters}><Filter size={13} /> More filters</button></div>
              </div>
            ) : result && viewMode === "summary" ? (
              <div className={loading ? "opacity-60 transition-opacity" : "transition-opacity"}>
                <p className="border-b border-slate-100 px-3 py-2 text-[11px] text-slate-500">Balances show posted activity for the selected period; transaction filters apply to Lines and Details.</p>
                <div className="hidden overflow-x-auto md:block">
                  <table className="rpt lg-ledger w-full min-w-[900px] text-[12px]">
                    <thead><tr><th className={th}>Ledger</th><th className={`${th} text-right`}>Opening Dr</th><th className={`${th} text-right`}>Opening Cr</th><th className={`${th} text-right`}>Period Dr</th><th className={`${th} text-right`}>Period Cr</th><th className={`${th} text-right`}>Closing Dr</th><th className={`${th} text-right`}>Closing Cr</th></tr></thead>
                    <tbody>
                      {activeGroupByFields.length ? renderSummaryGroupRows(summaryGroupTree) : summaryRows.map(summaryLedgerRow)}
                      <tr data-tone="total" className="bg-slate-50 font-semibold text-slate-900"><td className="border-t border-slate-300 px-3 py-1.5">Total</td>{Object.values(summaryTotals).map((v, i) => <td key={i} className="border-t border-slate-300 px-3 py-1.5 text-right tabular-nums">{v ? fmtMinor(v) : "—"}</td>)}</tr>
                      {summaryRows.length === 0 && <tr><td colSpan={7} className="px-3 py-6 text-center text-slate-500">No ledger balances in this selection.</td></tr>}
                    </tbody>
                  </table>
                </div>
                <div className="space-y-2 p-2 md:hidden">
                  {activeGroupByFields.length ? renderSummaryMobileGroups(summaryGroupTree) : summaryRows.map((s) => { const opening = balanceSides(s.opening), closing = balanceSides(s.closing), values = [opening.debit, opening.credit, minor(s.debit), minor(s.credit), closing.debit, closing.credit], selected = selectedSummaryLedgerId === s.generalLedgerId; return <article key={s.generalLedgerId} data-summary-row data-ledger-id={s.generalLedgerId} data-selected={selected} aria-selected={selected} className={`rounded-lg border p-2.5 ${selected ? "border-cobalt-500 bg-cobalt-50 ring-1 ring-cobalt-300" : "border-slate-200 bg-white"}`}>
                    <h2 className="truncate text-[12px] font-semibold text-slate-800"><button data-summary-ledger type="button" className="text-left hover:text-cobalt-800 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cobalt-600" onFocus={() => setSelectedSummaryLedgerId(s.generalLedgerId)} onKeyDown={onSummaryKey} onClick={() => drillIntoLedger(s.generalLedgerId)} aria-label={`View lines for ${s.name} (${s.code})`}>{s.name}<span className="ml-1.5 font-mono text-[11px] font-normal text-slate-500">{s.code}</span></button></h2>
                    <div className="mt-2 grid grid-cols-3 gap-x-2 gap-y-1.5 border-t border-slate-100 pt-2 text-[11px]">{["Opening Dr", "Opening Cr", "Period Dr", "Period Cr", "Closing Dr", "Closing Cr"].map((label, i) => <div key={label}><div className="text-slate-400">{label}</div><b className="tabular-nums">{values[i] ? fmtMinor(values[i]) : "—"}</b></div>)}</div>
                  </article>; })}
                  {summaryRows.length === 0 && <p className="px-2 py-6 text-center text-[12px] text-slate-500">No ledger balances in this selection.</p>}
                </div>
              </div>
            ) : result ? (
              <div className={loading ? "opacity-60 transition-opacity" : "transition-opacity"}>
                {lineGrouped && <p className="border-b border-sky-100 bg-sky-50/70 px-3 py-1.5 text-[10px] text-sky-900">Grouped by the selected hierarchy. Subtotals cover every line in the report, not just this page, and a group can continue on the next page. Opening/closing balances remain in Summary; each line’s running balance remains per ledger.</p>}
                <div className="hidden md:block">
                  <table className="rpt lg-ledger w-full min-w-[760px] text-[12px]">
                    <thead><tr><th className={`${th} w-6 pr-0`} /><th className={`${th} w-[92px]`}>Date</th><th className={th}>Particulars</th>{showSub && <th className={th}>Sub-ledger</th>}<th className={`${th} w-[120px] text-right`}>Debit</th><th className={`${th} w-[120px] text-right`}>Credit</th><th className={`${th} w-[150px] text-right`}>Balance</th></tr></thead>
                    <tbody>
                      {lineGrouped ? renderLineGroupRows(lineGroupTree) : blocks.map((b) => <Fragment key={b.key}>
                        {!single && <tr data-tone="g1"><td colSpan={cols} className="border-b border-slate-200 bg-slate-100 px-3 py-1 text-[12px] font-semibold text-slate-700">{b.name}<span className="ml-2 font-mono text-[11px] font-normal text-slate-500">{b.code}</span></td></tr>}
                        {b.start && <EdgeRow label={b.start.label} balance={b.start.balance} cols={cols} />}
                        {b.rows.length === 0 && <tr><td colSpan={cols} className="px-3 py-4 text-center text-slate-500">No transactions in this period.</td></tr>}
                        {b.rows.map(lineRow)}
                        {b.end && <EdgeRow label={b.end.label} balance={b.end.balance} debit={b.end.kind === "closing" ? b.end.debit : undefined} credit={b.end.kind === "closing" ? b.end.credit : undefined} cols={cols} strong={b.end.kind === "closing"} title={b.end.kind === "closing" ? edgeTitle : undefined} />}
                      </Fragment>)}
                    </tbody>
                  </table>
                </div>
                <div className="space-y-2 p-2 md:hidden">
                  {lineGrouped ? renderLineMobileGroups(lineGroupTree) : blocks.map((b) => <section key={b.key} className="space-y-1.5">
                    {!single && <h2 className="px-1 pt-1 text-[12px] font-semibold text-slate-700">{b.name}<span className="ml-1.5 font-mono text-[11px] font-normal text-slate-500">{b.code}</span></h2>}
                    {b.start && <div className="flex justify-between px-1 text-[12px] italic text-slate-600"><span>{b.start.label}</span><span className="tabular-nums">{balanceOf(b.start.balance)}</span></div>}
                    {b.rows.length === 0 && <p className="px-1 py-2 text-[12px] text-slate-500">No transactions in this period.</p>}
                    {b.rows.map((r) => { const key = rowKey(r), tag = statusTag(r), open = viewMode === "details" || expanded === key, selected = selectedRowKey === key; return (
                      <article key={key} aria-selected={selected} className={`overflow-hidden rounded-lg border ${selected ? "border-cobalt-500 bg-cobalt-50 ring-1 ring-cobalt-300" : "border-slate-200 bg-white"}`}>
                        <button data-row data-row-key={key} type="button" className="block w-full p-2.5 text-left" onFocus={() => setSelectedRowKey(key)} onClick={() => { setSelectedRowKey(key); toggleRow(key); }} onKeyDown={(e) => onRowKey(e, key)} aria-expanded={open}>
                          <div className="flex items-center justify-between gap-2"><span className="text-[11px] tabular-nums text-slate-500">{shownDate(r.d.slice(0, 10), p.calendar)}</span><span className="text-[13px] font-semibold text-cobalt-800">{voucherRef(r)}{tag && <span className={`ml-1.5 rounded px-1 text-[10px] font-semibold ring-1 ring-inset ${tag.cls}`}>{tag.text}</span>}</span></div>
                          <div className="mt-0.5 truncate text-[12px] text-slate-700">{particulars(r)}{r.subLedgerName ? ` · ${r.subLedgerName}` : ""}</div>
                          <div className="mt-1.5 grid grid-cols-3 gap-2 border-t border-slate-100 pt-1.5 text-[11px]"><div><div className="text-slate-400">Debit</div><b className="tabular-nums">{Number(r.debit) ? amount(r.debit) : "—"}</b></div><div><div className="text-slate-400">Credit</div><b className="tabular-nums">{Number(r.credit) ? amount(r.credit) : "—"}</b></div><div className="text-right"><div className="text-slate-400">Balance</div><b className="tabular-nums">{balanceText(r.running)}</b></div></div>
                        </button>
                        {open && <div className="border-t border-slate-200 bg-slate-50 p-3"><RowDetail r={r} show={detailShow} /></div>}
                      </article>); })}
                    {b.end && <div className="flex justify-between px-1 pb-1 text-[12px] font-semibold text-slate-800"><span>{b.end.label}</span><span className="tabular-nums">{balanceOf(b.end.balance)}</span></div>}
                  </section>)}
                </div>
              </div>
            ) : null}
        </div>
      </div>
    </section>
  );
}
