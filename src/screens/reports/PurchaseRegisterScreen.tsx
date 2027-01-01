import type { BranchChoice } from "../../types";
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { Bookmark, ChevronDown, Columns3, Download, Filter, GripVertical, Layers, Trash2, X } from "lucide-react";
import { purchaseApi, type PRegister } from "../../api";
import { DocHeader, groupIN } from "../../components/purchase/Bits";
import { DateInput } from "../../components/DateInput";
import { reportFilterError } from "../../components/reports/ReportFilters";
import {
  DIMENSIONS, STATES, addUp, collapse, dimensionLabel, filterRows, layout, monthOf, moveTo, registerColumns, registerRows,
  type Filters, type RegisterColumn, type RegisterRow, type Sort,
} from "../../lib/purchaseRegister";
import { moveColumn, orderColumns, readStored, store, withSetup, type Setup } from "../../lib/purchaseRegisterSetups";
import type { StatusInfo } from "../../types";
import { adToBs, bsToAd } from "../../lib/nepaliDate";
import { readGroupTotalsPlacement, writeGroupTotalsPlacement, type GroupTotalsPlacement } from "../../lib/reportGroupTotals";
import { useScreenRefresh } from "../../shell/useScreenRefresh";

const FETCH = 1000, DRAWN = 1000;
const money = (v: string | number | undefined) => groupIN(Number(v || 0).toFixed(2));
const number = (v: number) => String(Math.round(v * 1e6) / 1e6);
const date = (v: string | null, calendar: "BS" | "AD") => !v ? "—" : calendar === "BS" ? adToBs(v) ?? v : v;
function csvCell(value: unknown) { return `"${String(value ?? "").replace(/"/g, '""')}"`; }
const SHOWN_STORE = "namo.purchaseRegister.columns";
const ORDER_STORE = "namo.purchaseRegister.columnOrder";
const setupStore = (companyId: number) => `namo.purchaseRegister.setups.${companyId}`;

/** First and last AD day of the month that `ad` falls in, in the calendar on screen. */
export function monthRange(ad: string, calendar: "BS" | "AD"): [string, string] {
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  if (calendar === "AD") {
    const [y, m] = ad.split("-").map(Number);
    return [iso(new Date(Date.UTC(y, m - 1, 1))), iso(new Date(Date.UTC(y, m, 0)))];
  }
  const [y, m] = (adToBs(ad) ?? "").split("-").map(Number);
  const first = bsToAd(`${y}-${String(m).padStart(2, "0")}-01`);
  const next = bsToAd(m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`);
  if (!first || !next) return [ad, ad];
  return [first, iso(new Date(Date.parse(next) - 86_400_000))];
}
/** The months of the fiscal year, for the quick picks. */
export function monthsOf(start: string, end: string, calendar: "BS" | "AD") {
  const out: { label: string; from: string; to: string }[] = [];
  for (let day = start; day <= end && out.length < 18;) {
    const [from, to] = monthRange(day, calendar);
    const [y, name] = [monthOf(day, calendar).slice(0, 4), monthOf(day, calendar).slice(8)];
    out.push({ label: `${name} ${y}`, from, to });
    const next = new Date(Date.parse(to) + 86_400_000).toISOString().slice(0, 10);
    if (next <= day) break;
    day = next;
  }
  return out;
}

function cellText(c: RegisterColumn, r: RegisterRow, calendar: "BS" | "AD"): string {
  const v = c.value(r);
  if (c.kind === "date") return date(v as string | null, calendar);
  if (v === null || v === "") return "—";
  if (c.kind === "money") return money(v);
  if (c.kind === "qty") return number(v as number);
  return String(v);
}

/** Seq no box: type a number and press Enter (or leave the box) to move the row there. */
function SeqInput({ seq, onMove }: { seq: number; onMove: (to: number) => void }) {
  const [text, setText] = useState(String(seq));
  useEffect(() => setText(String(seq)), [seq]);
  const commit = () => { const to = Number(text); if (text.trim() && Number.isInteger(to) && to !== seq) onMove(to); setText(String(seq)); };
  return <input aria-label={`Seq no ${seq}`} inputMode="numeric" value={text} onChange={(e) => setText(e.target.value)} onClick={(e) => e.stopPropagation()} onFocus={(e) => e.target.select()} onBlur={commit}
    onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") commit(); }} className="input h-6 w-12 px-1 text-right text-[12px] tabular-nums" />;
}

/** A toolbar button with a panel under it; a click elsewhere or Escape closes it. */
export function Menu({ label, icon, open, onToggle, wide, children }: { label: string; icon?: ReactNode; open: boolean; onToggle: (open: boolean) => void; wide?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onToggle(false); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open, onToggle]);
  return <div ref={ref} className="relative" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onToggle(false); } }}>
    <button type="button" className="btn" aria-expanded={open} onClick={() => onToggle(!open)}>{icon}{label}<ChevronDown size={13} /></button>
    {open ? <div role="group" aria-label={label} className={`absolute left-0 top-full z-30 mt-1 rounded border border-slate-300 bg-white p-2 text-[12px] shadow-lg ${wide ? "w-[28rem]" : "w-60"}`}>{children}</div> : null}
  </div>;
}

export default function PurchaseRegisterScreen(p: {
  companyId: number; branchId: BranchChoice; userId: number; branchName: string; fyCode: string; fyStart: string; fyEnd: string; calendar: "BS" | "AD";
  setStatus: (s: StatusInfo) => void; dirtyRef: MutableRefObject<boolean>; onOpenSource: (screen: string, id: number) => void;
}) {
  const [period, setPeriod] = useState({ from: p.fyStart, to: p.fyEnd });
  const startFilters = useCallback((): Filters => ({ state: [STATES.POSTED], branch: [p.branchName] }), [p.branchName]);
  const [filters, setFilters] = useState<Filters>(startFilters);
  const [levels, setLevels] = useState<string[]>([]);
  const [totalsOnly, setTotalsOnly] = useState(false);
  const [totalsPlacement, setTotalsPlacement] = useState<GroupTotalsPlacement>(() => readGroupTotalsPlacement(p.userId));
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>(null);
  const [order, setOrder] = useState<string[]>([]);
  const [shown, setShown] = useState<Record<string, boolean>>(() => readStored(SHOWN_STORE, {}));
  // only the columns the user switched on or off are remembered in `shown`, so a new term column shows up by itself
  const [columnOrder, setColumnOrder] = useState<string[]>(() => readStored<string[]>(ORDER_STORE, []));
  const [dragged, setDragged] = useState("");
  const [setups, setSetups] = useState<Setup[]>(() => readStored<Setup[]>(setupStore(p.companyId), []));
  const [setupName, setSetupName] = useState("");
  const [setupError, setSetupError] = useState("");
  const [menu, setMenu] = useState("");
  const [dimension, setDimension] = useState("vendor");
  const [optionSearch, setOptionSearch] = useState("");
  const [data, setData] = useState<PRegister | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const periodError = reportFilterError({ ...period, masters: {} });

  useEffect(() => { p.dirtyRef.current = false; }, [p.dirtyRef]);
  useEffect(() => { setPeriod({ from: p.fyStart, to: p.fyEnd }); }, [p.fyStart, p.fyEnd]);
  useEffect(() => { setFilters(startFilters()); }, [startFilters, p.companyId]);

  // every bill of the period (all branches) is loaded, so filtering, grouping and totals always cover all of them
  const request = useRef(0);
  const load = useCallback(async () => {
    if (periodError) return;
    const mine = ++request.current;
    setBusy(true); setError(""); setData(null);
    try {
      const all: PRegister = { total: 0, rows: [], termColumns: [] };
      for (let offset = 0; ; offset += FETCH) {
        const part = await purchaseApi.register({ companyId: p.companyId, from: period.from || undefined, to: period.to || undefined, limit: FETCH, offset });
        all.total = part.total; all.rows.push(...part.rows);
        for (const t of part.termColumns) if (!all.termColumns.some((x) => x.id === t.id)) all.termColumns.push(t);
        if (offset + FETCH >= part.total || mine !== request.current) break;
      }
      if (mine === request.current) { setData(all); setOrder([]); }
    } catch (e) { if (mine === request.current) setError((e as Error).message || "Could not load the Purchase Register."); }
    finally { if (mine === request.current) setBusy(false); }
  }, [p.companyId, period, periodError]);
  useEffect(() => { void load(); }, [load]);

  const allRows = useMemo(() => data ? registerRows(data, p.calendar) : [], [data, p.calendar]);
  const rows = useMemo(() => filterRows(allRows, filters, search), [allRows, filters, search]);
  const columns = useMemo(() => registerColumns(data?.termColumns ?? [], rows), [data, rows]);
  const entries = useMemo(() => layout(rows, { levels, totalsOnly: totalsOnly && levels.length > 0, totalsPlacement, sort, order, columns: [...columns, ...levels.map((id): RegisterColumn => ({ id: `by:${id}`, label: id, kind: "text", value: (r) => [r.dims[id]].flat().join(", ") })), { id: "bills", label: "Bills", kind: "qty", value: (r) => r.bills }] }), [rows, levels, totalsOnly, totalsPlacement, sort, order, columns]);
  const bodyRows = useMemo(() => entries.flatMap((e) => e.kind === "row" ? [e.row] : []), [entries]);
  const grand = useMemo(() => rows.length ? collapse(rows, "total") : null, [rows]);
  const summed = totalsOnly && levels.length > 0;

  useEffect(() => { setSetups(readStored<Setup[]>(setupStore(p.companyId), [])); }, [p.companyId]);
  const ordered = useMemo(() => orderColumns(columns, columnOrder), [columns, columnOrder]);
  const isShown = (c: RegisterColumn) => shown[c.id] ?? !c.off;
  // totals only: the group's names lead, then what still says something for a whole group (a date across many bills does not)
  const groupColumns: RegisterColumn[] = summed ? [
    ...levels.map((id): RegisterColumn => ({ id: `by:${id}`, label: dimensionLabel(id), kind: "text", value: (r) => [r.dims[id]].flat().join(", ") })),
    { id: "bills", label: "Bills", kind: "qty", value: (r) => r.bills },
  ] : [];
  const kept = ordered.filter((c) => isShown(c) && (!summed || c.kind === "seq" || c.kind === "money" || (!levels.includes(c.id) && bodyRows.some((r) => c.value(r) !== "" && c.value(r) !== null))));
  const visible = summed ? [...kept.filter((c) => c.kind === "seq"), ...groupColumns, ...kept.filter((c) => c.kind !== "seq")] : kept;
  const saveShown = (next: Record<string, boolean>) => { setShown(next); store(SHOWN_STORE, next); };
  const saveColumnOrder = (next: string[]) => { setColumnOrder(next); store(ORDER_STORE, next); };
  const shiftColumn = (id: string, target?: string) => { if (target) saveColumnOrder(moveColumn(ordered.map((c) => c.id), id, target)); };

  const saveSetups = (next: Setup[]) => { setSetups(next); setSetupError(store(setupStore(p.companyId), next) ? "" : "This browser would not store it; the setup lasts until you leave this screen."); };
  const saveSetup = (name: string) => {
    if (!name.trim()) return;
    const wholeYear = period.from === p.fyStart && period.to === p.fyEnd;
    saveSetups(withSetup(setups, { name: name.trim(), period: wholeYear ? null : period, filters, levels, totalsOnly, sort, search, shown, columnOrder }));
    setSetupName("");
  };
  const openSetup = (x: Setup) => {
    setPeriod(x.period ?? { from: p.fyStart, to: p.fyEnd }); setFilters(x.filters); setLevels(x.levels); setTotalsOnly(x.totalsOnly);
    setSort(x.sort); setSearch(x.search); setOrder([]); saveShown(x.shown); saveColumnOrder(x.columnOrder); setMenu("");
  };
  const toggleMenu = useCallback((name: string) => (open: boolean) => setMenu((current) => open ? name : current === name ? "" : current), []);
  const right = (c: RegisterColumn) => c.kind === "money" || c.kind === "qty";

  const ticked = filters[dimension] ?? [];
  const options = useMemo(() => [...new Set([...allRows.flatMap((r) => [r.dims[dimension]].flat()), ...(filters[dimension] ?? [])])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), [allRows, dimension, filters]);
  const tick = (value: string, on: boolean) => { setFilters((f) => ({ ...f, [dimension]: on ? [...(f[dimension] ?? []), value] : (f[dimension] ?? []).filter((v) => v !== value) })); setOrder([]); };
  const setLevel = (at: number, id: string) => { setLevels((l) => { const next = l.slice(0, at); if (id) next.push(id); if (at === 0 && l[1] && l[1] !== id && id) next.push(l[1]); return next; }); setOrder([]); };
  const chooseTotalsPlacement = (value: GroupTotalsPlacement) => { setTotalsPlacement(value); writeGroupTotalsPlacement(p.userId, value); };
  const clickSort = (id: string) => { setOrder([]); setSort((s) => s?.id !== id ? { id, dir: 1 } : s.dir === 1 ? { id, dir: -1 } : null); };
  const months = useMemo(() => monthsOf(p.fyStart, p.fyEnd, p.calendar), [p.fyStart, p.fyEnd, p.calendar]);
  const pick = (from: string, to: string) => { setPeriod({ from, to }); setMenu(""); };
  const today = new Date().toISOString().slice(0, 10);
  const thisMonth = monthRange(today, p.calendar);
  const lastMonth = monthRange(new Date(Date.parse(thisMonth[0]) - 86_400_000).toISOString().slice(0, 10), p.calendar);

  useEffect(() => p.setStatus({ mode: "view", count: rows.length, shown: bodyRows.length, message: error || (busy || !data ? "Loading…" : "Ready"), kind: error ? "err" : "info", hints: ["Click a column heading to sort", "Type a Seq no to move a row; select a row to open its bill"] }), [data, rows.length, bodyRows.length, error, busy, p.setStatus]);

  const exportCsv = () => {
    const line = (r: RegisterRow, seq: number | string, first?: string) => visible.map((c, i) => {
      const v = c.kind === "seq" ? seq : c.kind === "money" || c.kind === "qty" ? c.value(r) : cellText(c, r, p.calendar).replace(/^—$/, "");
      return csvCell(first !== undefined && i === 0 ? first : v);
    }).join(",");
    const lead = summed ? [] : levels;
    const head = [...lead.map(dimensionLabel), ...visible.map((c) => c.label)].map(csvCell).join(",");
    let seq = 0;
    const body = bodyRows.map((r) => [...lead.map((id) => csvCell([r.dims[id]].flat().join(", "))), line(r, ++seq)].join(","));
    const blob = new Blob(["﻿" + [head, ...body].join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = "purchase-register.csv"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const periodLabel = `${date(period.from || null, p.calendar)} to ${date(period.to || null, p.calendar)}`;
  const th = "sticky top-0 border-b border-slate-300 bg-slate-100 px-2.5 py-2 text-[11.5px] font-semibold text-slate-600";
  const td = "border-b border-slate-100 px-2.5 py-2 align-top";
  const tag = "inline-flex max-w-xs items-center gap-1 rounded-full border border-blue-200 bg-blue-50 py-0.5 pl-2.5 pr-1 text-[11.5px] text-blue-900";
  let seq = 0, drawn = 0;

  useScreenRefresh(() => { if (!busy) void load(); });
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <DocHeader title="Purchase Register" branchName={p.branchName} fyCode={p.fyCode} />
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
        <Menu label="Filter" icon={<Filter size={13} />} open={menu === "filter"} onToggle={toggleMenu("filter")} wide>
          <div className="flex gap-2">
            <div className="max-h-80 w-40 shrink-0 overflow-auto border-r border-slate-200 pr-1">
              {DIMENSIONS.filter((d) => d.id !== "bill").map((d, i, list) => <div key={d.id}>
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
              {DIMENSIONS.filter((d) => !d.filterOnly && (at === 0 || d.id !== levels[0])).map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
            </select>
          </label>)}
          <label className="mt-1 flex items-center gap-2"><input type="checkbox" checked={totalsOnly} disabled={!levels.length} onChange={(e) => { setTotalsOnly(e.target.checked); setOrder([]); }} />Totals only (one row per group)</label>
          <fieldset className="mt-2 border-t border-slate-200 pt-2"><legend className="font-medium text-slate-600">Group totals</legend><div className="mt-1 flex gap-3"><label className="flex items-center gap-1.5"><input type="radio" name="purchase-group-totals-placement" checked={totalsPlacement === "below"} onChange={() => chooseTotalsPlacement("below")} />Below each group</label><label className="flex items-center gap-1.5"><input type="radio" name="purchase-group-totals-placement" checked={totalsPlacement === "above"} onChange={() => chooseTotalsPlacement("above")} />Above each group</label></div></fieldset>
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
            <input aria-label="Setup name" value={setupName} maxLength={40} onChange={(e) => setSetupName(e.target.value)} placeholder="Area-wise products" className="input h-7 min-w-0 flex-1 text-[12px]" />
            <button type="submit" className="btn" disabled={!setupName.trim()}>Save</button>
          </form>
          {setupError ? <p role="alert" className="mt-1 text-rose-700">{setupError}</p> : null}
        </Menu>
        <input aria-label="Search register" value={search} onChange={(e) => { setSearch(e.target.value); setOrder([]); }} placeholder="Search bill, inv no, vendor, PAN, product" className="input h-8 w-72 text-[12px]" />
        <span className="ml-auto flex gap-2">
          <button type="button" className="btn" disabled={!bodyRows.length || !visible.length} onClick={exportCsv}><Download size={13} /> Export</button>
        </span>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-slate-200 px-5 py-1.5 text-[12px] text-slate-600">
        <span className={tag}>{periodLabel}<span className="pr-1.5" /></span>
        {Object.entries(filters).filter(([, v]) => v.length).map(([id, values]) => <span key={id} className={tag}>
          <span className="truncate" title={values.join(", ")}>{dimensionLabel(id)}: {values.length > 2 ? `${values.length} ticked` : values.join(", ")}</span>
          <button type="button" aria-label={`Remove ${dimensionLabel(id)} filter`} onClick={() => { setFilters((f) => ({ ...f, [id]: [] })); setOrder([]); }}><X size={12} /></button>
        </span>)}
        {levels.length ? <span className={tag}><span>Grouped: {levels.map(dimensionLabel).join(" → ")}{summed ? " · totals only" : ""}</span><button type="button" aria-label="Remove grouping" onClick={() => { setLevels([]); setTotalsOnly(false); setOrder([]); }}><X size={12} /></button></span> : null}
        {search.trim() ? <span className={tag}><span>Search: {search.trim()}</span><button type="button" aria-label="Clear search" onClick={() => setSearch("")}><X size={12} /></button></span> : null}
        {sort || order.length ? <button type="button" className="text-blue-700" onClick={() => { setSort(null); setOrder([]); }}>Reset order</button> : null}
        <span className="ml-auto flex gap-4">
          <span>{grand ? `${grand.bills.toLocaleString()} bills` : "0 bills"}</span>
          <span>Basic <b className="tabular-nums text-slate-800">{money(grand?.basic)}</b></span>
          <span>Terms <b className="tabular-nums text-slate-800">{money(addUp([grand?.net ?? 0, -(grand?.basic ?? 0)]))}</b></span>
          <span>Net <b className="tabular-nums text-slate-800">{money(grand?.net)}</b></span>
        </span>
      </div>
      {error ? <p role="alert" className="mx-5 mt-3 text-[13px] text-rose-700">{error}</p> : null}
      <div className="lg-scroll min-h-0 flex-1 overflow-auto px-5 py-3">
        {busy && !data ? <p className="text-slate-500">Loading…</p> : grand ? (
          <table className="rpt w-full border-collapse whitespace-nowrap text-[12.5px]">
            <thead><tr>{visible.map((c) => <th key={c.id} aria-sort={sort?.id === c.id ? sort.dir === 1 ? "ascending" : "descending" : undefined} className={`${th} ${right(c) ? "text-right" : "text-left"}`}>
              {c.kind === "seq" ? c.label : <button type="button" className="font-semibold" onClick={() => clickSort(c.id)}>{c.label}{sort?.id === c.id ? sort.dir === 1 ? " ▲" : " ▼" : ""}</button>}
            </th>)}</tr></thead>
            <tbody>{entries.map((e) => {
              if (drawn >= DRAWN) return null;
              drawn++;
              if (e.kind === "group") {
                const lead = Math.max(1, visible.findIndex((c) => c.kind === "money"));
                return <tr key={`g:${e.key}`} data-tone={`g${Math.min(e.level + 1, 4)}`} className={e.level === 0 ? "bg-slate-200/70" : "bg-slate-100/80"}>
                  <td colSpan={lead} className={`${td} font-semibold`} style={{ paddingLeft: 10 + e.level * 16 }}>{e.label}</td>
                  {visible.slice(lead).map((c) => <td key={c.id} className={`${td} text-right font-semibold tabular-nums`}>{totalsPlacement === "above" && c.kind === "money" ? money(c.value(e.row) as number) : ""}</td>)}
                </tr>;
              }
              if (e.kind === "subtotal") {
                const lead = Math.max(1, visible.findIndex((c) => c.kind === "money"));
                return <tr key={`s:${e.key}`} data-tone="sub" className="bg-slate-50 font-semibold text-slate-700"><td colSpan={lead} className={`${td} border-t border-slate-300`} style={{ paddingLeft: 10 + e.level * 16 }}>Subtotal · {e.label}</td>{visible.slice(lead).map((c) => <td key={c.id} className={`${td} border-t border-slate-300 text-right tabular-nums`}>{c.kind === "money" ? money(c.value(e.row) as number) : ""}</td>)}</tr>;
              }
              const r = e.row, at = ++seq;
              const open = () => { if (r.billId) p.onOpenSource("purchase-bills", r.billId); };
              return <tr key={r.key} role={r.billId ? "link" : undefined} tabIndex={0} onClick={open} onKeyDown={(ev) => { if (ev.key === "Enter") open(); }} className={r.billId ? "cursor-pointer hover:bg-blue-50" : ""}>
                {visible.map((c) => <td key={c.id} className={`${td} ${right(c) ? "text-right tabular-nums" : ""} ${c.id === "billNo" ? "font-mono text-blue-700" : ""} ${c.id === "net" ? "font-medium" : ""}`}>
                  {c.kind === "seq" ? <SeqInput seq={at} onMove={(to) => setOrder(moveTo(bodyRows, r.key, to))} /> : cellText(c, r, p.calendar)}
                </td>)}
              </tr>;
            })}</tbody>
            <tfoot><tr>{visible.map((c, i) => <td key={c.id} className={`sticky bottom-0 border-t border-slate-300 bg-slate-100 px-2.5 py-2 font-semibold ${right(c) ? "text-right tabular-nums" : ""}`}>
              {c.kind === "money" ? money(c.value(grand) as number) : i === 0 ? "Total" : ""}
            </td>)}</tr></tfoot>
          </table>
        ) : data ? <p className="py-8 text-center text-[13px] text-slate-500">{allRows.length ? `Nothing matches. ${allRows.length.toLocaleString()} item lines in this period are hidden by the filters above; remove a tag to see them.` : "No purchase bills in this period."}</p> : null}
        {entries.length > DRAWN ? <p className="py-2 text-[12px] text-slate-500">Showing the first {DRAWN.toLocaleString()} lines. Totals and Export cover everything.</p> : null}
      </div>
    </section>
  );
}
