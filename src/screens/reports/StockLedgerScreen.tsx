import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { Bookmark, Columns3, Download, Filter, GripVertical, Layers, RefreshCw, Trash2, X } from "lucide-react";
import { stockApi, type StockLedgerResult } from "../../api";
import { DocHeader, groupIN } from "../../components/purchase/Bits";
import { DateInput } from "../../components/DateInput";
import { reportFilterError } from "../../components/reports/ReportFilters";
import { DIMENSIONS, collapse, dimensionLabel, filterRows, layout, ledgerColumns, ledgerRows, movementColumns, splitsBuckets, type LedgerColumn, type LedgerRow } from "../../lib/stockLedger";
import type { Filters, Sort } from "../../lib/purchaseRegister";
import { moveColumn, orderColumns, readStored, store, withSetup, type Setup } from "../../lib/purchaseRegisterSetups";
import { Menu, monthRange, monthsOf } from "./PurchaseRegisterScreen";
import type { StatusInfo } from "../../types";
import { adToBs } from "../../lib/nepaliDate";
import { readGroupTotalsPlacement, writeGroupTotalsPlacement, type GroupTotalsPlacement } from "../../lib/reportGroupTotals";

// STOCK LEDGER REPORT. Works like the Purchase Register (period, filter, group by, columns, saved setups, search, export, click a line to open its document),
// on stock movements. "Quantity" is the plain ledger; "Quantity and value" adds value by the Stock Valuation rules (the server does the costing).
const DRAWN = 1000;
const money = (v: number) => groupIN(v.toFixed(2));
/** 12,34,567.5 : Indian grouping of the whole part, the decimals as they are (up to 6) */
const quantity = (v: number) => {
  const [whole, frac] = String(Math.round(Math.abs(v) * 1e6) / 1e6).split(".");
  const grouped = whole.length > 3 ? whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," + whole.slice(-3) : whole;
  return `${v < 0 ? "-" : ""}${grouped}${frac ? "." + frac : ""}`;
};
/** a balance the report cannot tell for the lines on screen shows as a dash, not as zero */
const dash = (v: number | null | undefined, show: (n: number) => string) => (v === null ? "—" : show(v ?? 0));
const date = (v: string | null, calendar: "BS" | "AD") => !v ? "—" : calendar === "BS" ? adToBs(v) ?? v : v;
const csvCell = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
// the Stock Summary is this same screen opened as a preset, with its own remembered columns and saved setups
const storeKeys = (ns: string) => ({ valued: `${ns}.valued`, shown: `${ns}.columns`, order: `${ns}.columnOrder`, setups: (companyId: number) => `${ns}.setups.${companyId}` });
const BALANCE = new Set(["openQty", "closeQty", "openValue", "closeValue"]);
const numeric = (c: LedgerColumn) => c.kind === "qty" || c.kind === "money" || c.kind === "rate";

function cellText(c: LedgerColumn, r: LedgerRow, calendar: "BS" | "AD"): string {
  const v = c.value(r);
  if (c.kind === "date") return date(v as string | null, calendar);
  if (v === null && r.kind === "GROUP" && BALANCE.has(c.id)) return "—"; // a group whose opening or closing cannot be told (a filter hid lines between)
  if (v === null || v === "") return "";
  if (c.kind === "money" || c.kind === "rate") return money(v as number);
  if (c.kind === "qty") return quantity(v as number);
  return String(v);
}

export default function StockLedgerScreen(p: {
  companyId: number; branchId: number; userId: number; branchName: string; fyCode: string; fyStart: string; fyEnd: string; calendar: "BS" | "AD";
  setStatus: (s: StatusInfo) => void; dirtyRef: MutableRefObject<boolean>; onOpenSource: (screen: string, id: number) => void;
  /** "summary": one line per product (under its product group) with opening, in, out and balance, values on. "movement": the same lines with the net quantity of each
   *  kind of movement (purchases, sales, transfers ..) between opening and closing. Default: the full ledger. */
  mode?: "ledger" | "summary" | "movement";
}) {
  const movement = p.mode === "movement";
  const summary = p.mode === "summary";
  const title = movement ? "Stock Movement" : summary ? "Stock Summary" : "Stock Ledger";
  const keys = storeKeys(movement ? "namo.stockMovement" : summary ? "namo.stockSummary" : "namo.stockLedger");
  const [period, setPeriod] = useState({ from: p.fyStart, to: p.fyEnd });
  const [valued, setValued] = useState<boolean>(() => { const saved = readStored<boolean | null>(keys.valued, null); return saved === null ? summary : saved === true; });
  const [filters, setFilters] = useState<Filters>({});
  const [levels, setLevels] = useState<string[]>(summary || movement ? ["productGroup", "product"] : ["product"]);
  const [totalsOnly, setTotalsOnly] = useState(summary || movement);
  const [totalsPlacement, setTotalsPlacement] = useState<GroupTotalsPlacement>(() => readGroupTotalsPlacement(p.userId));
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>(null);
  const [shown, setShown] = useState<Record<string, boolean>>(() => readStored(keys.shown, {}));
  const [columnOrder, setColumnOrder] = useState<string[]>(() => readStored<string[]>(keys.order, []));
  const [dragged, setDragged] = useState("");
  const [setups, setSetups] = useState<Setup[]>(() => readStored<Setup[]>(keys.setups(p.companyId), []));
  const [setupName, setSetupName] = useState("");
  const [setupError, setSetupError] = useState("");
  const [menu, setMenu] = useState("");
  const [dimension, setDimension] = useState("product");
  const [optionSearch, setOptionSearch] = useState("");
  const [data, setData] = useState<StockLedgerResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const periodError = reportFilterError({ ...period, masters: {} });

  useEffect(() => { p.dirtyRef.current = false; }, [p.dirtyRef]);
  useEffect(() => { setPeriod({ from: p.fyStart, to: p.fyEnd }); }, [p.fyStart, p.fyEnd]);
  useEffect(() => { setFilters({}); }, [p.companyId, p.branchId]);

  // the whole period is loaded (the running balances need all of it), so filtering, grouping and totals always cover every line
  const request = useRef(0);
  const load = useCallback(async () => {
    if (periodError || !period.from || !period.to) return;
    const mine = ++request.current;
    setBusy(true); setError(""); setData(null);
    try {
      const result = await stockApi.ledger({ companyId: p.companyId, branchId: p.branchId, from: period.from, to: period.to, valued });
      if (mine === request.current) setData(result);
    } catch (e) { if (mine === request.current) setError((e as Error).message || `Could not load the ${title}.`); }
    finally { if (mine === request.current) setBusy(false); }
  }, [p.companyId, p.branchId, period, periodError, valued]);
  useEffect(() => { void load(); }, [load]);

  const allRows = useMemo(() => data ? ledgerRows(data, p.calendar) : [], [data, p.calendar]);
  const rows = useMemo(() => filterRows(allRows, filters, search), [allRows, filters, search]);
  const kinds = useMemo(() => [...new Set(allRows.flatMap((r) => Object.keys(r.moves)))], [allRows]);
  const columns = useMemo(() => movement ? movementColumns(valued, kinds) : ledgerColumns(valued), [movement, valued, kinds]);
  const split = splitsBuckets(levels, filters);
  const entries = useMemo(() => layout(rows, { levels, totalsOnly: totalsOnly && levels.length > 0, totalsPlacement, sort, columns, split }), [rows, levels, totalsOnly, totalsPlacement, sort, columns, split]);
  const bodyRows = useMemo(() => entries.flatMap((e) => e.kind === "row" ? [e.row] : []), [entries]);
  const grand = useMemo(() => rows.length ? collapse(rows, "total", split) : null, [rows, split]);
  const summed = totalsOnly && levels.length > 0;
  const unmatched = valued && rows.some((r) => r.missingCost);

  useEffect(() => { setSetups(readStored<Setup[]>(keys.setups(p.companyId), [])); }, [p.companyId]);
  const ordered = useMemo(() => orderColumns(columns, columnOrder), [columns, columnOrder]);
  const isShown = (c: LedgerColumn) => shown[c.id] ?? !c.off;
  // totals only: the group's names lead, then what still says something for a whole group (a date across many lines does not)
  const groupColumns: LedgerColumn[] = summed ? levels.map((id): LedgerColumn => ({ id: `by:${id}`, label: dimensionLabel(id), kind: "text", value: (r) => r.dims[id] })) : [];
  const kept = ordered.filter((c) => isShown(c) && (!summed || numeric(c) || (!levels.includes(c.id) && bodyRows.some((r) => c.value(r) !== "" && c.value(r) !== null))));
  const visible = summed ? [...groupColumns, ...kept] : kept;
  const saveShown = (next: Record<string, boolean>) => { setShown(next); store(keys.shown, next); };
  const saveColumnOrder = (next: string[]) => { setColumnOrder(next); store(keys.order, next); };
  const shiftColumn = (id: string, target?: string) => { if (target) saveColumnOrder(moveColumn(ordered.map((c) => c.id), id, target)); };
  const chooseMode = (next: boolean) => { setValued(next); store(keys.valued, next); setSort(null); };

  const saveSetups = (next: Setup[]) => { setSetups(next); setSetupError(store(keys.setups(p.companyId), next) ? "" : "This browser would not store it; the setup lasts until you leave this screen."); };
  const saveSetup = (name: string) => {
    if (!name.trim()) return;
    const wholeYear = period.from === p.fyStart && period.to === p.fyEnd;
    saveSetups(withSetup(setups, { name: name.trim(), period: wholeYear ? null : period, filters, levels, totalsOnly, sort, search, shown, columnOrder }));
    setSetupName("");
  };
  const openSetup = (x: Setup) => {
    setPeriod(x.period ?? { from: p.fyStart, to: p.fyEnd }); setFilters(x.filters); setLevels(x.levels); setTotalsOnly(x.totalsOnly);
    setSort(x.sort); setSearch(x.search); saveShown(x.shown); saveColumnOrder(x.columnOrder); setMenu("");
  };
  const toggleMenu = useCallback((name: string) => (open: boolean) => setMenu((current) => open ? name : current === name ? "" : current), []);

  const ticked = filters[dimension] ?? [];
  const options = useMemo(() => [...new Set([...allRows.map((r) => r.dims[dimension]), ...(filters[dimension] ?? [])])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), [allRows, dimension, filters]);
  const tick = (value: string, on: boolean) => setFilters((f) => ({ ...f, [dimension]: on ? [...(f[dimension] ?? []), value] : (f[dimension] ?? []).filter((v) => v !== value) }));
  const setLevel = (at: number, id: string) => setLevels((l) => { const next = l.slice(0, at); if (id) next.push(id); if (at === 0 && l[1] && l[1] !== id && id) next.push(l[1]); return next; });
  const chooseTotalsPlacement = (value: GroupTotalsPlacement) => { setTotalsPlacement(value); writeGroupTotalsPlacement(p.userId, value); };
  const clickSort = (id: string) => setSort((s) => s?.id !== id ? { id, dir: 1 } : s.dir === 1 ? { id, dir: -1 } : null);
  const months = useMemo(() => monthsOf(p.fyStart, p.fyEnd, p.calendar), [p.fyStart, p.fyEnd, p.calendar]);
  const pick = (from: string, to: string) => { setPeriod({ from, to }); setMenu(""); };
  const today = new Date().toISOString().slice(0, 10);
  const thisMonth = monthRange(today, p.calendar);
  const lastMonth = monthRange(new Date(Date.parse(thisMonth[0]) - 86_400_000).toISOString().slice(0, 10), p.calendar);

  useEffect(() => p.setStatus({ mode: "view", count: rows.length, shown: bodyRows.length, message: error || (busy || !data ? "Loading…" : "Ready"), kind: error ? "err" : "info", hints: ["Click a column heading to sort", "Select a line to open its document"] }), [data, rows.length, bodyRows.length, error, busy, p.setStatus]);

  const exportCsv = () => {
    const lead = summed ? [] : levels;
    const head = [...lead.map(dimensionLabel), ...visible.map((c) => c.label)].map(csvCell).join(",");
    const body = bodyRows.map((r) => [...lead.map((id) => csvCell(r.dims[id])), ...visible.map((c) => csvCell(numeric(c) ? c.value(r) : cellText(c, r, p.calendar)))].join(","));
    const blob = new Blob(["﻿" + [head, ...body].join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = `${movement ? "stock-movement" : summary ? "stock-summary" : "stock-ledger"}${valued ? "-with-value" : ""}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const periodLabel = `${date(period.from || null, p.calendar)} to ${date(period.to || null, p.calendar)}`;
  const th = "sticky top-0 border-b border-slate-300 bg-slate-100 px-2.5 py-2 text-[11.5px] font-semibold text-slate-600";
  const td = "border-b border-slate-100 px-2.5 py-2 align-top";
  const tag = "inline-flex max-w-xs items-center gap-1 rounded-full border border-blue-200 bg-blue-50 py-0.5 pl-2.5 pr-1 text-[11.5px] text-blue-900";
  const seg = (on: boolean) => `px-3 py-1 text-[12px] ${on ? "bg-blue-700 font-semibold text-white" : "bg-white text-slate-700 hover:bg-slate-100"}`;
  let drawn = 0;

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <DocHeader title={title} branchName={p.branchName} fyCode={p.fyCode} />
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-5 py-2">
        <Menu label="Period" open={menu === "period"} onToggle={toggleMenu("period")}>
          <label className="block font-medium text-slate-600">From ({p.calendar})<DateInput fieldName="report.from" value={period.from} onChange={(from) => setPeriod((v) => ({ ...v, from }))} calendar={p.calendar} hasError={!!periodError} onBlurField={() => {}} /></label>
          <label className="mt-1 block font-medium text-slate-600">To ({p.calendar})<DateInput fieldName="report.to" value={period.to} onChange={(to) => setPeriod((v) => ({ ...v, to }))} calendar={p.calendar} hasError={!!periodError} onBlurField={() => {}} /></label>
          {periodError ? <p role="alert" className="text-rose-700">{periodError}</p> : null}
          <div className="mt-2 flex flex-wrap gap-2 border-t border-slate-200 pt-2">
            <button type="button" className="text-blue-700" onClick={() => pick(p.fyStart, p.fyEnd)}>Full year</button>
            <button type="button" className="text-blue-700" onClick={() => pick(...thisMonth)}>This month</button>
            <button type="button" className="text-blue-700" onClick={() => pick(...lastMonth)}>Last month</button>
          </div>
          <div className="mt-1 grid max-h-40 grid-cols-2 gap-x-2 overflow-auto border-t border-slate-200 pt-1">
            {months.map((m) => <button key={m.from} type="button" className="py-0.5 text-left text-blue-700" onClick={() => pick(m.from, m.to)}>{m.label}</button>)}
          </div>
        </Menu>
        <span role="group" aria-label="Report type" className="inline-flex overflow-hidden rounded border border-slate-300">
          <button type="button" aria-pressed={!valued} className={seg(!valued)} onClick={() => chooseMode(false)}>Quantity</button>
          <button type="button" aria-pressed={valued} className={seg(valued)} onClick={() => chooseMode(true)}>Quantity and value</button>
        </span>
        <Menu label="Filter" icon={<Filter size={13} />} open={menu === "filter"} onToggle={toggleMenu("filter")} wide>
          <div className="flex gap-2">
            <div className="max-h-80 w-40 shrink-0 overflow-auto border-r border-slate-200 pr-1">
              {DIMENSIONS.map((d, i, list) => <div key={d.id}>
                {d.more && !list[i - 1]?.more ? <p className="mt-1 border-t border-slate-200 pt-1 text-[10.5px] uppercase text-slate-400">More</p> : null}
                <button type="button" aria-pressed={dimension === d.id} onClick={() => { setDimension(d.id); setOptionSearch(""); }} className={`block w-full rounded px-2 py-1 text-left ${dimension === d.id ? "bg-blue-100 font-semibold text-blue-900" : "hover:bg-slate-100"}`}>{d.label}{filters[d.id]?.length ? ` (${filters[d.id].length})` : ""}</button>
              </div>)}
            </div>
            <div className="min-w-0 flex-1">
              <input aria-label={`Search ${dimensionLabel(dimension)}`} value={optionSearch} onChange={(e) => setOptionSearch(e.target.value)} placeholder={`Search ${dimensionLabel(dimension).toLowerCase()}`} className="input mb-1 h-7 w-full text-[12px]" />
              <div className="max-h-72 overflow-auto">
                {options.filter((v) => v.toLowerCase().includes(optionSearch.trim().toLowerCase())).map((v) => <label key={v} className="flex items-center gap-2 py-0.5"><input type="checkbox" checked={ticked.includes(v)} onChange={(e) => tick(v, e.target.checked)} />{v}</label>)}
                {!options.length ? <p className="text-slate-500">Nothing in this period.</p> : null}
              </div>
              <p className="mt-1 border-t border-slate-200 pt-1 text-[11px] text-slate-500">Nothing ticked means all.</p>
            </div>
          </div>
        </Menu>
        <Menu label="Group by" icon={<Layers size={13} />} open={menu === "group"} onToggle={toggleMenu("group")}>
          {[0, 1].map((at) => <label key={at} className="mb-1 block font-medium text-slate-600">{at === 0 ? "First" : "Then"}
            <select aria-label={at === 0 ? "Group by" : "Then by"} disabled={at === 1 && !levels[0]} value={levels[at] ?? ""} onChange={(e) => setLevel(at, e.target.value)} className="input mt-0.5 h-8 w-full text-[12px]">
              <option value="">None</option>
              {DIMENSIONS.filter((d) => at === 0 || d.id !== levels[0]).map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
            </select>
          </label>)}
          <label className="mt-1 flex items-center gap-2"><input type="checkbox" checked={totalsOnly} disabled={!levels.length} onChange={(e) => setTotalsOnly(e.target.checked)} />Totals only (one row per group)</label>
          <fieldset className="mt-2 border-t border-slate-200 pt-2"><legend className="font-medium text-slate-600">Group totals</legend><div className="mt-1 flex gap-3"><label className="flex items-center gap-1.5"><input type="radio" name="stock-group-totals-placement" checked={totalsPlacement === "below"} onChange={() => chooseTotalsPlacement("below")} />Below each group</label><label className="flex items-center gap-1.5"><input type="radio" name="stock-group-totals-placement" checked={totalsPlacement === "above"} onChange={() => chooseTotalsPlacement("above")} />Above each group</label></div></fieldset>
        </Menu>
        <Menu label="Columns" icon={<Columns3 size={13} />} open={menu === "columns"} onToggle={toggleMenu("columns")}>
          <div className="mb-1 flex gap-2 border-b border-slate-200 pb-1">
            <button type="button" className="text-blue-700" onClick={() => saveShown(Object.fromEntries(columns.map((c) => [c.id, true])))}>Show all</button>
            <button type="button" className="text-blue-700" onClick={() => { saveShown({}); saveColumnOrder([]); }}>Default</button>
          </div>
          <div className="max-h-72 overflow-auto">{ordered.map((c, i) => <div key={c.id} draggable
            onDragStart={(e) => { setDragged(c.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", c.id); }}
            onDragOver={(e) => { if (dragged) e.preventDefault(); }} onDrop={(e) => { e.preventDefault(); shiftColumn(dragged, c.id); setDragged(""); }} onDragEnd={() => setDragged("")}
            className={`flex cursor-grab items-center gap-2 rounded py-0.5 ${dragged === c.id ? "bg-blue-100" : "hover:bg-slate-100"}`}>
            <button type="button" aria-label={`Move ${c.label}: press up or down arrow`} className="cursor-grab text-slate-400"
              onKeyDown={(e) => { if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); shiftColumn(c.id, ordered[i + (e.key === "ArrowUp" ? -1 : 1)]?.id); } }}><GripVertical size={13} /></button>
            <label className="flex flex-1 items-center gap-2"><input type="checkbox" checked={isShown(c)} onChange={(e) => saveShown({ ...shown, [c.id]: e.target.checked })} />{c.label}</label>
          </div>)}</div>
          <p className="mt-1 border-t border-slate-200 pt-1 text-[11px] text-slate-500">Drag to reorder.</p>
        </Menu>
        <Menu label="Setups" icon={<Bookmark size={13} />} open={menu === "setups"} onToggle={toggleMenu("setups")}>
          <div className="max-h-60 overflow-auto">
            {setups.map((x) => <div key={x.name} className="flex items-center gap-1">
              <button type="button" className="min-w-0 flex-1 truncate rounded px-1 py-1 text-left text-blue-700 hover:bg-slate-100" title={`Open ${x.name}`} onClick={() => openSetup(x)}>{x.name}</button>
              <button type="button" className="text-[11px] text-slate-500 hover:text-blue-700" title="Replace with what is on screen now" onClick={() => saveSetup(x.name)}>Update</button>
              <button type="button" aria-label={`Delete setup ${x.name}`} className="p-1 text-slate-400 hover:text-rose-700" onClick={() => { if (window.confirm(`Delete the setup "${x.name}"?`)) saveSetups(setups.filter((y) => y.name !== x.name)); }}><Trash2 size={12} /></button>
            </div>)}
            {!setups.length ? <p className="text-slate-500">No saved setups yet.</p> : null}
          </div>
          <form className="mt-1 flex gap-1 border-t border-slate-200 pt-2" onSubmit={(e) => { e.preventDefault(); saveSetup(setupName); }}>
            <input aria-label="Setup name" value={setupName} maxLength={40} onChange={(e) => setSetupName(e.target.value)} placeholder="Godown-wise stock" className="input h-7 min-w-0 flex-1 text-[12px]" />
            <button type="submit" className="btn" disabled={!setupName.trim()}>Save</button>
          </form>
          {setupError ? <p role="alert" className="mt-1 text-rose-700">{setupError}</p> : null}
        </Menu>
        <input aria-label="Search ledger" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search doc no, party, product, batch" className="input h-8 w-64 text-[12px]" />
        <span className="ml-auto flex gap-2">
          <button type="button" className="btn" disabled={!bodyRows.length || !visible.length} onClick={exportCsv}><Download size={13} /> Export</button>
          <button type="button" className="btn" onClick={() => void load()} disabled={busy}><RefreshCw size={13} /> Refresh</button>
        </span>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-slate-200 px-5 py-1.5 text-[12px] text-slate-600">
        <span className={tag}>{periodLabel}<span className="pr-1.5" /></span>
        {Object.entries(filters).filter(([, v]) => v.length).map(([id, values]) => <span key={id} className={tag}>
          <span className="truncate" title={values.join(", ")}>{dimensionLabel(id)}: {values.length > 2 ? `${values.length} ticked` : values.join(", ")}</span>
          <button type="button" aria-label={`Remove ${dimensionLabel(id)} filter`} onClick={() => setFilters((f) => ({ ...f, [id]: [] }))}><X size={12} /></button>
        </span>)}
        {levels.length ? <span className={tag}><span>Grouped: {levels.map(dimensionLabel).join(" → ")}{summed ? " · totals only" : ""}</span><button type="button" aria-label="Remove grouping" onClick={() => { setLevels([]); setTotalsOnly(false); }}><X size={12} /></button></span> : null}
        {search.trim() ? <span className={tag}><span>Search: {search.trim()}</span><button type="button" aria-label="Clear search" onClick={() => setSearch("")}><X size={12} /></button></span> : null}
        {sort ? <button type="button" className="text-blue-700" onClick={() => setSort(null)}>Reset order</button> : null}
        <span className="ml-auto flex flex-wrap gap-x-4 gap-y-1">
          <span>{grand ? grand.lines.toLocaleString() : 0} lines</span>
          <span>Opening <b className="tabular-nums text-slate-800">{dash(grand?.openQty, quantity)}</b>{valued ? <b className="tabular-nums text-slate-800"> · {dash(grand?.openValue, money)}</b> : null}</span>
          <span>In <b className="tabular-nums text-slate-800">{quantity(grand?.inQty ?? 0)}</b>{valued ? <b className="tabular-nums text-slate-800"> · {money(grand?.inValue ?? 0)}</b> : null}</span>
          <span>Out <b className="tabular-nums text-slate-800">{quantity(grand?.outQty ?? 0)}</b>{valued ? <b className="tabular-nums text-slate-800"> · {money(grand?.outValue ?? 0)}</b> : null}</span>
          <span>Closing <b className="tabular-nums text-slate-800">{dash(grand?.closeQty, quantity)}</b>{valued ? <b className="tabular-nums text-slate-800"> · {dash(grand?.closeValue, money)}</b> : null}{grand?.unit === "Mixed" ? <span className="text-slate-500"> (mixed units)</span> : null}</span>
        </span>
      </div>
      {valued ? <p className="shrink-0 border-b border-slate-200 bg-slate-50 px-5 py-1 text-[11.5px] text-slate-500">
        Value follows each product's valuation method, as in Stock Valuation. A line's value is the change in the product's stock value it caused; Receipt cost is the bill or challan rate with landed cost. With weighted average the two can differ, because the average is over all receipts to date.
      </p> : null}
      {unmatched ? <p role="status" className="mx-5 mt-2 border border-amber-300 bg-amber-50 px-2 py-1 text-[12px] text-amber-800">Some receipts have no cost; the value of those products may be understated.</p> : null}
      {error ? <p role="alert" className="mx-5 mt-3 text-[13px] text-rose-700">{error}</p> : null}
      <div className="lg-scroll min-h-0 flex-1 overflow-auto px-5 py-3">
        {busy && !data ? <p className="text-slate-500">Loading…</p> : grand ? (
          <table className="rpt lg-ledger w-full whitespace-nowrap text-[12.5px]">
            <thead><tr>{visible.map((c) => <th key={c.id} aria-sort={sort?.id === c.id ? sort.dir === 1 ? "ascending" : "descending" : undefined} className={`${th} ${numeric(c) ? "text-right" : "text-left"}`}>
              <button type="button" className="font-semibold" onClick={() => clickSort(c.id)}>{c.label}{sort?.id === c.id ? sort.dir === 1 ? " ▲" : " ▼" : ""}</button>
            </th>)}</tr></thead>
            <tbody>{entries.map((e) => {
              if (drawn >= DRAWN) return null;
              drawn++;
              if (e.kind === "group") {
                const lead = Math.max(1, visible.findIndex(numeric));
                return <tr key={`g:${e.key}`} data-tone={`g${Math.min(e.level + 1, 4)}`} className={e.level === 0 ? "bg-slate-200/70" : "bg-slate-100/80"}>
                  <td colSpan={lead} className={`${td} font-semibold`} style={{ paddingLeft: 10 + e.level * 16 }}>{e.label}</td>
                  {visible.slice(lead).map((c) => <td key={c.id} className={`${td} text-right font-semibold tabular-nums`}>{totalsPlacement === "above" && (c.kind === "qty" || c.kind === "money") ? cellText(c, e.row, p.calendar) : ""}</td>)}
                </tr>;
              }
              if (e.kind === "subtotal") {
                const lead = Math.max(1, visible.findIndex(numeric));
                return <tr key={`s:${e.key}`} data-tone="sub" className="bg-slate-50 font-semibold text-slate-700"><td colSpan={lead} className={`${td} border-t border-slate-300`} style={{ paddingLeft: 10 + e.level * 16 }}>Subtotal · {e.label}</td>{visible.slice(lead).map((c) => <td key={c.id} className={`${td} border-t border-slate-300 text-right tabular-nums`}>{c.kind === "qty" || c.kind === "money" ? cellText(c, e.row, p.calendar) : ""}</td>)}</tr>;
              }
              const r = e.row;
              const open = () => { if (r.screen && r.docId) p.onOpenSource(r.screen, r.docId); };
              const link = !!(r.screen && r.docId);
              return <tr key={r.key} role={link ? "link" : undefined} tabIndex={0} onClick={open} onKeyDown={(ev) => { if (ev.key === "Enter") open(); }}
                className={`${link ? "cursor-pointer hover:bg-blue-50" : ""} ${r.kind === "OPENING" ? "bg-amber-50/60 italic" : ""}`}>
                {visible.map((c) => <td key={c.id} className={`${td} ${numeric(c) ? "text-right tabular-nums" : ""} ${c.id === "docNo" ? "font-mono text-blue-700" : ""} ${c.id === "closeQty" || c.id === "closeValue" ? "font-medium" : ""}`}>
                  {cellText(c, r, p.calendar)}{c.id === "receiptCost" && r.missingCost ? <span title="This receipt has no cost" className="text-amber-700">?</span> : null}
                </td>)}
              </tr>;
            })}</tbody>
            <tfoot><tr>{visible.map((c, i) => <td key={c.id} className={`sticky bottom-0 border-t border-slate-300 bg-slate-100 px-2.5 py-2 font-semibold ${numeric(c) ? "text-right tabular-nums" : ""}`}>
              {c.kind === "qty" || c.kind === "money" ? cellText(c, grand, p.calendar) : i === 0 ? "Total" : ""}
            </td>)}</tr></tfoot>
          </table>
        ) : data ? <p className="py-8 text-center text-[13px] text-slate-500">{allRows.length ? `Nothing matches. ${allRows.length.toLocaleString()} lines in this period are hidden by the filters above; remove a tag to see them.` : "No stock movements in this period."}</p> : null}
        {entries.length > DRAWN ? <p className="py-2 text-[12px] text-slate-500">Showing the first {DRAWN.toLocaleString()} lines. Totals and Export cover everything.</p> : null}
      </div>
    </section>
  );
}
