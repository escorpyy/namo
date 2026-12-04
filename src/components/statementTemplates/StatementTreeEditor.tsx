import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Eye, EyeOff, Folder, GripVertical, List, Plus, RotateCw, Search, Sigma, Sparkles, Trash2, X } from "lucide-react";
import type { StatementTemplateDefinition as Def, StatementTemplateStatement as St } from "../../api";
import {
  SPECIALS, STATEMENT_TYPES, addAccountRow, addHeading, addSpecial, addTargets, autoBuild, availableTerms, canIndent, evaluateTerms, flatten, formulaText, indentRow, insertTotal,
  linesOf, mappingLabel, moveRow, moveRowTo, outdentRow, placedTargets, removeRow, removeTarget, setChildSign, setTerms, signOfChild, specialInUse, targetKeyOf, termsOf, toggleShowTotal,
  unplacedAccounts, updateRow, type Chart, type RowKind, type SpecialKey, type Target, type Term,
} from "../../lib/statementTree";

type Props = {
  definition: Def;
  statement: St;
  readOnly: boolean;
  chart: Chart;
  /** Row amounts (by row code) from the last saved layout. */
  values: Record<string, string | null>;
  valuesNote: string;
  valuesBusy: boolean;
  onRefreshValues: () => void;
  onChange: (next: Def) => void;
};

const title: Record<string, string> = { PL: "Profit & Loss", BS: "Balance Sheet" };
const money = (v: string | number | null | undefined) => (v == null || v === "" ? "" : Number(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const iconBtn = "inline-flex h-6 w-6 items-center justify-center rounded text-slate-500 hover:bg-slate-200 hover:text-slate-900 disabled:opacity-30 disabled:hover:bg-transparent";

function KindIcon({ kind }: { kind: RowKind }) {
  const common = { size: 13, className: "shrink-0 text-slate-500" };
  return kind === "heading" ? <Folder {...common} /> : kind === "account" ? <List {...common} /> : kind === "builtin" ? <Sparkles {...common} /> : <Sigma {...common} className="shrink-0 text-blue-700" />;
}
const kindHelp: Record<RowKind, string> = {
  heading: "Section title (no total)", account: "Holds account groups / subgroups", rollup: "Section with a total that adds up the rows under it", total: "Calculated total", builtin: "Built-in value",
};

function Overlay({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
    <div className="flex max-h-[92vh] w-full max-w-xl flex-col rounded-t-lg bg-white shadow-xl sm:rounded-lg">{children}</div>
  </div>;
}

/** Build or edit a total: name it, then tick the rows to add (+) or subtract (−). */
function TotalBuilder({ definition, statement, edit, afterCode, values, onApply, onClose }: {
  definition: Def; statement: St; edit: string | null; afterCode: string | null; values: Record<string, string | null>; onApply: (next: Def) => void; onClose: () => void;
}) {
  const rows = useMemo(() => flatten(definition, statement), [definition, statement]);
  const avail = useMemo(() => availableTerms(definition, statement, edit), [definition, statement, edit]);
  const labelOf = useMemo(() => new Map(rows.map((r) => [r.line.code, r.line.label])), [rows]);
  const [name, setName] = useState(edit ? labelOf.get(edit) ?? "" : "");
  const [picked, setPicked] = useState<Map<string, 1 | -1>>(new Map(edit ? termsOf(definition, statement, edit).map((t) => [t.code, t.sign]) : []));
  const [q, setQ] = useState("");
  const [where, setWhere] = useState(afterCode ?? "");
  const terms: Term[] = [...picked].map(([code, sign]) => ({ code, sign }));
  const preview = terms.map((t, i) => `${t.sign < 0 ? "− " : i ? "+ " : ""}${labelOf.get(t.code) ?? t.code}`).join(" ");
  const value = evaluateTerms(terms, values);
  const click = (code: string, sign: 1 | -1) => setPicked((cur) => { const next = new Map(cur); if (next.get(code) === sign) next.delete(code); else next.set(code, sign); return next; });
  const shown = avail.filter((r) => !q || r.line.label.toLowerCase().includes(q.toLowerCase()));
  const apply = () => {
    if (!name.trim() || !terms.length) return;
    if (edit) onApply(updateRow(setTerms(definition, statement, edit, terms), statement, edit, { label: name.trim() }));
    else onApply(insertTotal(definition, statement, name.trim(), terms, where || null).def);
    onClose();
  };
  return <Overlay onClose={onClose}>
    <div className="flex items-center justify-between border-b px-4 py-3"><h3 className="font-semibold text-slate-900">{edit ? "Edit total" : "Insert total"}</h3><button type="button" className={iconBtn} onClick={onClose} aria-label="Close"><X size={16} /></button></div>
    <div className="space-y-3 overflow-auto p-4">
      <label className="block text-xs font-medium text-slate-600">Name of the total<input className="fld mt-1" autoFocus maxLength={160} placeholder="e.g. Gross Profit" value={name} onChange={(e) => setName(e.target.value)} /></label>
      {!edit && <label className="block text-xs font-medium text-slate-600">Place it<select className="fld mt-1" value={where} onChange={(e) => setWhere(e.target.value)}><option value="">At the end</option>{rows.map((r) => <option key={r.line.code} value={r.line.code}>{"  ".repeat(r.depth)}Below: {r.line.label}</option>)}</select></label>}
      <div>
        <div className="mb-1 flex items-center justify-between gap-2"><span className="text-xs font-medium text-slate-600">Choose the rows to use <span className="font-normal text-slate-500">(+ adds, − subtracts)</span></span><input className="fld h-7 w-40" placeholder="Search rows" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="max-h-64 overflow-auto rounded border">
          {shown.length ? shown.map((r) => {
            const sign = picked.get(r.line.code);
            return <div key={r.line.code} className={`flex items-center gap-2 border-b px-2 py-1 text-xs last:border-b-0 ${sign ? "bg-blue-50" : ""}`}>
              <div className="flex min-w-0 flex-1 items-center gap-1.5" style={{ paddingLeft: r.depth * 14 }}><KindIcon kind={r.kind} /><span className="truncate" title={kindHelp[r.kind]}>{r.line.label}</span></div>
              <span className="w-24 shrink-0 text-right tabular-nums text-slate-500">{money(values[r.line.code])}</span>
              <button type="button" className={`h-6 w-7 rounded border text-sm font-semibold ${sign === 1 ? "border-blue-700 bg-blue-700 text-white" : "bg-white text-slate-600 hover:bg-slate-100"}`} aria-pressed={sign === 1} onClick={() => click(r.line.code, 1)}>+</button>
              <button type="button" className={`h-6 w-7 rounded border text-sm font-semibold ${sign === -1 ? "border-rose-600 bg-rose-600 text-white" : "bg-white text-slate-600 hover:bg-slate-100"}`} aria-pressed={sign === -1} onClick={() => click(r.line.code, -1)}>−</button>
            </div>;
          }) : <p className="p-4 text-center text-xs text-slate-500">{avail.length ? "No rows match." : "Add some rows first, then build a total from them."}</p>}
        </div>
      </div>
      <div className="rounded border bg-slate-50 px-3 py-2 text-xs">
        <div className="font-medium text-slate-700">{name.trim() || "Total"} = <span className="font-normal">{preview || "pick rows above"}</span></div>
        {value !== null && <div className="mt-1 tabular-nums text-slate-900">Now: <strong>{money(value)}</strong> <span className="text-slate-500">(from the last saved amounts)</span></div>}
      </div>
    </div>
    <div className="flex justify-end gap-2 border-t px-4 py-3"><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={!name.trim() || !terms.length} onClick={apply}>{edit ? "Save total" : "Insert total"}</button></div>
  </Overlay>;
}

/** Choose account groups / subgroups for a row. Already placed ones are greyed out. */
function AccountPicker({ definition, statement, chart, addTo, afterCode, onApply, onClose }: {
  definition: Def; statement: St; chart: Chart; addTo: string | null; afterCode: string | null; onApply: (next: Def) => void; onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<Target[]>([]);
  const [oneEach, setOneEach] = useState(true);
  const [label, setLabel] = useState("");
  const placed = placedTargets(definition, statement);
  const rowLabel = (code: string) => linesOf(definition, statement).find((l) => l.code === code)?.label ?? code;
  const types = STATEMENT_TYPES[statement] ?? [];
  const has = (t: Target) => picked.some((p) => p.kind === t.kind && p.id === t.id);
  const flip = (t: Target) => setPicked((cur) => (has(t) ? cur.filter((p) => !(p.kind === t.kind && p.id === t.id)) : [...cur, t]));
  const needle = q.trim().toLowerCase();
  const groups = chart.groups.filter((g) => types.includes(g.type)).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }))
    .map((g) => ({ g, subs: chart.subgroups.filter((s) => s.groupId === g.id) }))
    .filter(({ g, subs }) => !needle || g.name.toLowerCase().includes(needle) || subs.some((s) => s.name.toLowerCase().includes(needle)));
  const apply = () => {
    if (!picked.length) return;
    if (addTo) onApply(addTargets(definition, statement, chart, addTo, picked));
    else if (oneEach || picked.length === 1) {
      let next = definition, after = afterCode;
      for (const t of picked) { const r = addAccountRow(next, statement, chart, [t], after, picked.length === 1 ? label : undefined); if (r) { next = r.def; after = r.code; } }
      onApply(next);
    } else { const r = addAccountRow(definition, statement, chart, picked, afterCode, label); if (r) onApply(r.def); }
    onClose();
  };
  const item = (t: Target, name: string, indent: boolean) => {
    const holder = placed.get(targetKeyOf(t.kind, t.id));
    return <label key={targetKeyOf(t.kind, t.id)} className={`flex items-center gap-2 border-b px-2 py-1.5 text-xs last:border-b-0 ${holder ? "bg-slate-50 text-slate-400" : "cursor-pointer hover:bg-blue-50"}`} style={{ paddingLeft: indent ? 28 : 8 }}>
      <input type="checkbox" disabled={!!holder} checked={has(t)} onChange={() => flip(t)} />
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {holder && <span className="shrink-0 text-[10px]">in “{rowLabel(holder)}”</span>}
    </label>;
  };
  return <Overlay onClose={onClose}>
    <div className="flex items-center justify-between border-b px-4 py-3"><h3 className="font-semibold text-slate-900">{addTo ? `Add accounts to “${rowLabel(addTo)}”` : "Add accounts"}</h3><button type="button" className={iconBtn} onClick={onClose} aria-label="Close"><X size={16} /></button></div>
    <div className="space-y-3 overflow-auto p-4">
      <input className="fld" autoFocus placeholder="Search groups and subgroups" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="max-h-72 overflow-auto rounded border">
          {groups.length ? groups.map(({ g, subs }) => <div key={g.id}>
            {item({ kind: "group", id: g.id }, `${g.name} — whole group`, false)}
            {subs.filter((s) => !needle || g.name.toLowerCase().includes(needle) || s.name.toLowerCase().includes(needle)).map((s) => item({ kind: "subgroup", id: s.id }, s.name, true))}
            {(chart.ledgers ?? []).filter((l) => l.groupId === g.id && (!needle || `${l.code} ${l.name}`.toLowerCase().includes(needle))).map((l) => item({ kind: "ledger", id: l.id }, `${l.code} — ${l.name}`, true))}
          </div>) : <p className="p-4 text-center text-xs text-slate-500">No account groups for this statement.</p>}
      </div>
      {!addTo && picked.length > 1 && <label className="flex items-center gap-2 text-xs text-slate-700"><input type="checkbox" checked={oneEach} onChange={(e) => setOneEach(e.target.checked)} />One row for each chosen item</label>}
      {!addTo && (picked.length === 1 || (picked.length > 1 && !oneEach)) && <label className="block text-xs font-medium text-slate-600">Row name (optional)<input className="fld mt-1" maxLength={160} value={label} onChange={(e) => setLabel(e.target.value)} /></label>}
      <p className="text-[11px] text-slate-500">A subgroup row beats its group row, so a group row only collects what the subgroup rows do not.</p>
    </div>
    <div className="flex justify-end gap-2 border-t px-4 py-3"><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={!picked.length} onClick={apply}>{addTo ? "Add" : `Add ${picked.length || ""} row${picked.length === 1 ? "" : "s"}`.replace("  ", " ")}</button></div>
  </Overlay>;
}

export function StatementTreeEditor({ definition, statement, readOnly, chart, values, valuesNote, valuesBusy, onRefreshValues, onChange }: Props) {
  const rows = useMemo(() => flatten(definition, statement), [definition, statement]);
  const kindByCode = useMemo(() => new Map(rows.map((r) => [r.line.code, r.kind])), [rows]);
  const [pickedRow, setPickedRow] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [totalDlg, setTotalDlg] = useState<{ edit: string | null; after: string | null } | null>(null);
  const [accountDlg, setAccountDlg] = useState<{ addTo: string | null; after: string | null } | null>(null);
  const [buildDlg, setBuildDlg] = useState(false);
  const [buildGroups, setBuildGroups] = useState<number[]>([]);
  const [dragCode, setDragCode] = useState<string | null>(null);
  const selected = pickedRow && kindByCode.has(pickedRow) ? pickedRow : null;
  const visibleRows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter(({ line }) => {
      const mappings = definition.mappings.filter((mapping) => mapping.statement === statement && mapping.lineCode === line.code).map((mapping) => mappingLabel(chart, mapping)).join(" ");
      return `${line.code} ${line.label} ${mappings}`.toLowerCase().includes(needle);
    });
  }, [chart, definition.mappings, query, rows, statement]);
  const unplaced = useMemo(() => unplacedAccounts(definition, statement, chart), [definition, statement, chart]);
  const lastKind = selected ? kindByCode.get(selected) : undefined;
  const apply = (next: Def) => onChange(next);

  const buildFromChart = () => {
    if (rows.length && !window.confirm(`Replace the ${title[statement]} rows with a fresh layout built from your chart of accounts? Your current rows for this statement will be removed.`)) return;
    setBuildGroups(chart.groups.filter((g) => (STATEMENT_TYPES[statement] ?? []).includes(g.type)).map((g) => g.id));
    setBuildDlg(true);
  };
  const confirmBuild = () => { setPickedRow(null); apply(autoBuild(definition, statement, chart, { groupIds: buildGroups, exactHierarchy: true })); setBuildDlg(false); };
  useEffect(() => {
    if (!readOnly && !rows.length && chart.groups.length) apply(autoBuild(definition, statement, chart, { exactHierarchy: true }));
    // Only bootstrap a genuinely empty statement; subsequent edits remain user-controlled.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statement, chart.groups.length]);
  const newSection = () => {
    const name = window.prompt("Section name:", "New section");
    if (!name?.trim()) return;
    const r = addHeading(definition, statement, name.trim(), selected);
    setPickedRow(r.code); apply(r.def);
  };
  const newSpecial = (key: SpecialKey) => {
    const r = addSpecial(definition, statement, key, selected);
    if (r) { setPickedRow(r.code); apply(r.def); }
  };
  const addOneGroup = (target: Target) => { const r = addAccountRow(definition, statement, chart, [target], selected); if (r) { setPickedRow(r.code); apply(r.def); } };
  const addAllUnplaced = () => {
    let next = definition, after = selected;
    for (const { group, subs, groupFree } of unplaced) {
      if (subs.length) for (const s of subs) { const r = addAccountRow(next, statement, chart, [{ kind: "subgroup", id: s.id }], after); if (r) { next = r.def; after = r.code; } }
      if (groupFree && !subs.length) { const r = addAccountRow(next, statement, chart, [{ kind: "group", id: group.id }], after); if (r) { next = r.def; after = r.code; } }
    }
    apply(next);
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const editing = !!target?.closest("input,textarea,select,[contenteditable='true']");
      if (editing) return;
      if (event.key === "/") { event.preventDefault(); document.querySelector<HTMLInputElement>("[data-statement-search]")?.focus(); return; }
      if (!event.altKey || readOnly) return;
      const key = event.key.toLowerCase();
      if (key === "a") { event.preventDefault(); setAccountDlg({ addTo: null, after: selected }); }
      else if (key === "g") { event.preventDefault(); newSection(); }
      else if (key === "t") { event.preventDefault(); setTotalDlg({ edit: null, after: selected }); }
      else if (key === "b") { event.preventDefault(); buildFromChart(); }
      else if (key === "r") { event.preventDefault(); onRefreshValues(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [buildFromChart, newSection, onRefreshValues, readOnly, selected]);
  const specials = SPECIALS.filter((s) => s.statements.includes(statement) && !specialInUse(definition, statement, s.key));
  const noteFor = (code: string) => values[code];
  const selectedRow = selected ? rows.find((row) => row.line.code === selected) ?? null : null;
  const selectedMappings = selectedRow?.kind === "account" ? definition.mappings.filter((mapping) => mapping.statement === statement && mapping.lineCode === selectedRow.line.code) : [];
  const accountRows = rows.filter((row) => row.kind === "account");
  const mappedAccountRows = accountRows.filter((row) => definition.mappings.some((mapping) => mapping.statement === statement && mapping.lineCode === row.line.code)).length;
  const showSide = !!selectedRow || (!readOnly && unplaced.length > 0);
  // Keep the statement as the primary work surface; use the right rail for selected-line properties and account coverage.
  return <section className={`grid items-start gap-2 ${showSide ? "xl:grid-cols-[minmax(0,1fr)_minmax(210px,20%)]" : ""}`} aria-label={`${title[statement]} layout`}>
    <div className="min-w-0 space-y-2">
    <div className="rounded border bg-white shadow-sm">
      <div className="rounded-t border-b bg-slate-50 px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="text-sm font-semibold text-slate-900">{title[statement]} layout</h2><p className="text-[10px] text-slate-500">Click a row to inspect it. Use the buttons below to add accounts, sections, and totals.</p></div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn" disabled={readOnly} onClick={buildFromChart}><Sparkles size={14} /> Build from chart</button>
          <button type="button" className="btn" disabled={readOnly} onClick={() => setAccountDlg({ addTo: null, after: selected })}><Plus size={14} /> Accounts</button>
          <button type="button" className="btn" disabled={readOnly} onClick={newSection}><Folder size={14} /> Section</button>
          <button type="button" className="btn btn-primary" disabled={readOnly} onClick={() => setTotalDlg({ edit: null, after: selected })}><Sigma size={14} /> Insert total</button>
          {specials.length > 0 && !readOnly && <select className="fld h-8 w-40" value="" aria-label="Add a built-in row" onChange={(e) => { if (e.target.value) newSpecial(e.target.value as SpecialKey); }}><option value="">+ Built-in row…</option>{specials.map((s) => <option key={s.key} value={s.key} title={s.hint}>{s.label}</option>)}</select>}
        </div>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
        <span>{selected ? <>New rows go below <strong className="text-slate-700">{rows.find((r) => r.line.code === selected)?.line.label}</strong> ({lastKind ? kindHelp[lastKind].toLowerCase() : ""})</> : "New rows go at the end — click a row to place them below it."}</span>
        <span className="ml-auto flex items-center gap-2">{valuesNote && <span className="text-amber-700">{valuesNote}</span>}<button type="button" className="inline-flex items-center gap-1 rounded border bg-white px-2 py-0.5 text-slate-700 hover:bg-slate-100 disabled:opacity-50" disabled={valuesBusy} onClick={onRefreshValues}><RotateCw size={11} className={valuesBusy ? "animate-spin" : ""} />Refresh amounts</button></span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <label className="relative flex min-w-[220px] flex-1 items-center"><Search size={13} className="pointer-events-none absolute left-2 text-slate-400" /><input id="statement-line-search" data-statement-search className="fld h-7 pl-7" aria-label={`Search ${title[statement]} lines`} placeholder="Search lines, codes, or mappings ( / )" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        <span className="text-[10px] text-slate-500">{query ? `${visibleRows.length} of ${rows.length} lines` : `${rows.length} lines`} · Shortcuts: Alt+A accounts, Alt+G section, Alt+T total</span>
        {query && <button type="button" className="text-[11px] text-cyan-800 hover:underline" onClick={() => setQuery("")}>Clear search</button>}
      </div>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(160px,24%)] border-b bg-white px-3 py-1.5 text-[9px] font-semibold uppercase tracking-wide text-slate-500">
        <span>Statement line · mapping</span><span className="text-right">Saved-period amount</span>
      </div>
    </div>

    {rows.length === 0 ? <div className="rounded border border-dashed bg-white p-8 text-center text-sm text-slate-500">
      <p>No rows yet for {title[statement]}.</p>
      {!readOnly && <button type="button" className="btn btn-primary mt-3" onClick={buildFromChart}><Sparkles size={14} /> Build it from my chart of accounts</button>}
    </div> : <div className="overflow-hidden rounded border bg-white" role="tree" aria-label={`${title[statement]} rows`}>
      {visibleRows.length ? visibleRows.map(({ line, depth, kind }) => {
        const sel = selected === line.code;
        const parentCode = line.parentCode ?? null;
        const underRollup = !!parentCode && kindByCode.get(parentCode) === "rollup";
        const sign = underRollup ? signOfChild(definition, statement, line.code) : 1;
        const maps = kind === "account" ? definition.mappings.filter((m) => m.statement === statement && m.lineCode === line.code) : [];
        const builtinAccount = maps.some((m) => m.glSetupRole || m.accountFlag);
        const amount = noteFor(line.code);
        const roleClass = line.role === "MASTER_GROUP" ? "bg-slate-100 font-semibold uppercase tracking-wide text-slate-700" : line.role === "ACCOUNT_GROUP" ? "border-t font-semibold text-slate-700" : line.role === "ACCOUNT_GROUP_TOTAL" ? "border-t-2 bg-slate-50 font-bold" : line.role === "MASTER_GROUP_TOTAL" ? "border-t-2 bg-blue-100 font-bold [border-bottom:3px_double_#94a3b8]" : kind === "rollup" || kind === "total" ? "bg-slate-50" : "";
        return <div key={line.code} role="treeitem" aria-selected={sel} draggable={!readOnly} onDragStart={() => setDragCode(line.code)} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); if (dragCode) apply(moveRowTo(definition, statement, dragCode, line.code)); setDragCode(null); }} className={`flex flex-wrap items-center gap-x-2 gap-y-1 border-b px-2 py-1 last:border-b-0 ${sel ? "bg-blue-50 ring-1 ring-inset ring-blue-300" : roleClass}`} onClick={() => setPickedRow(line.code)}>
          <div className="flex min-w-[220px] flex-1 flex-wrap items-center gap-1.5" style={{ paddingLeft: depth * 22 }}>
            {!readOnly && <GripVertical size={14} className="shrink-0 cursor-grab text-slate-400" aria-label="Drag to reorder" />}
            {underRollup && <button type="button" disabled={readOnly} title={sign < 0 ? "Subtracted from the section total — click to add instead" : "Added to the section total — click to subtract instead"} className={`h-5 w-5 shrink-0 rounded border text-xs font-bold leading-none ${sign < 0 ? "border-rose-300 bg-rose-50 text-rose-700" : "border-slate-300 bg-white text-slate-500"}`} onClick={(e) => { e.stopPropagation(); apply(setChildSign(definition, statement, line.code, sign < 0 ? 1 : -1)); }}>{sign < 0 ? "−" : "+"}</button>}
            <span title={kindHelp[kind]}><KindIcon kind={kind} /></span>
            <input className={`fld h-7 min-w-[120px] flex-1 ${kind === "heading" || kind === "rollup" ? "font-semibold" : ""}`} aria-label="Row name" disabled={readOnly} maxLength={160} value={line.label} onChange={(e) => apply(updateRow(definition, statement, line.code, { label: e.target.value }))} />
            {maps.map((m, i) => <span key={i} className="inline-flex max-w-[260px] items-center gap-1 rounded bg-blue-100 px-1.5 py-0.5 text-[10px] text-blue-900"><span className="truncate">{mappingLabel(chart, m)}</span>{!readOnly && <button type="button" aria-label="Remove" className="shrink-0 hover:text-rose-700" onClick={(e) => { e.stopPropagation(); apply(removeTarget(definition, statement, chart, line.code, m)); }}><X size={10} /></button>}</span>)}
            {kind === "account" && !readOnly && !builtinAccount && <button type="button" className="rounded border border-dashed px-1.5 py-0.5 text-[10px] text-slate-500 hover:bg-slate-100" onClick={(e) => { e.stopPropagation(); setAccountDlg({ addTo: line.code, after: line.code }); }}>+ accounts</button>}
            {kind === "total" && <button type="button" className="max-w-[320px] truncate rounded px-1 text-left text-[11px] text-blue-800 hover:underline" disabled={readOnly} title="Edit this total" onClick={(e) => { e.stopPropagation(); setTotalDlg({ edit: line.code, after: null }); }}>= {formulaText(definition, statement, line.code) || "no rows yet — click to choose"}</button>}
            {kind === "builtin" && <span className="text-[10px] text-slate-500">built-in</span>}
          </div>
          <div className="w-28 shrink-0 text-right text-xs tabular-nums text-slate-800" aria-label="Amount">{kind === "heading" ? "" : amount == null ? <span className="text-slate-300">—</span> : money(amount)}</div>
          {!readOnly && <div className="flex shrink-0 items-center">
            <button type="button" className={iconBtn} title="Move up" onClick={(e) => { e.stopPropagation(); apply(moveRow(definition, statement, line.code, -1)); }}><ArrowUp size={13} /></button>
            <button type="button" className={iconBtn} title="Move down" onClick={(e) => { e.stopPropagation(); apply(moveRow(definition, statement, line.code, 1)); }}><ArrowDown size={13} /></button>
            <button type="button" className={iconBtn} title="Move out one level" disabled={!parentCode} onClick={(e) => { e.stopPropagation(); apply(outdentRow(definition, statement, line.code)); }}><ChevronLeft size={13} /></button>
            <button type="button" className={iconBtn} title="Nest under the row above" disabled={!canIndent(definition, statement, line.code)} onClick={(e) => { e.stopPropagation(); apply(indentRow(definition, statement, line.code)); }}><ChevronRight size={13} /></button>
            <button type="button" className={iconBtn} title="Insert a total below this row" onClick={(e) => { e.stopPropagation(); setPickedRow(line.code); setTotalDlg({ edit: null, after: line.code }); }}><Sigma size={13} /></button>
            {(kind === "heading" || kind === "rollup") && <button type="button" className={`${iconBtn} ${kind === "rollup" ? "text-blue-700" : ""}`} title={kind === "rollup" ? "Showing a total for this section — click to show only the title" : "Show a total for this section"} onClick={(e) => { e.stopPropagation(); apply(toggleShowTotal(definition, statement, line.code)); }}><Sigma size={13} className={kind === "rollup" ? "fill-blue-100" : ""} /></button>}
            {kind !== "heading" && <button type="button" className={iconBtn} title={line.showWhenZero ? "Shown even when zero — click to hide when zero" : "Hidden when zero — click to always show"} onClick={(e) => { e.stopPropagation(); apply(updateRow(definition, statement, line.code, { showWhenZero: !line.showWhenZero })); }}>{line.showWhenZero ? <Eye size={13} /> : <EyeOff size={13} />}</button>}
            <button type="button" className={`${iconBtn} hover:!text-rose-700`} title="Delete this row (rows under it move up)" onClick={(e) => { e.stopPropagation(); if (window.confirm(`Delete “${line.label}”?`)) apply(removeRow(definition, statement, line.code)); }}><Trash2 size={13} /></button>
          </div>}
        </div>;
      }) : <div className="p-8 text-center text-sm text-slate-500">No statement lines match “{query}”. <button type="button" className="text-cyan-800 underline" onClick={() => setQuery("")}>Clear search</button></div>}
    </div>}

    </div>
    {showSide && <aside className="min-w-0 space-y-2 xl:sticky xl:top-0" aria-label="Statement inspector">
      {selectedRow && <section className="overflow-hidden rounded border bg-white shadow-sm" aria-label="Selected line details">
        <div className="border-b bg-slate-50 px-3 py-2"><div className="flex items-center justify-between gap-2"><h3 className="text-xs font-semibold text-slate-800">Line inspector</h3><span className="rounded bg-blue-100 px-1.5 py-0.5 font-mono text-[10px] text-blue-800">{selectedRow.line.code}</span></div><p className="mt-0.5 truncate text-[11px] text-slate-500" title={selectedRow.line.label}>{selectedRow.line.label}</p></div>
        <div className="space-y-2 p-3">
          <div className="flex items-center justify-between gap-2 text-[11px]"><span className="text-slate-500">Line type</span><span className="font-medium text-slate-700">{selectedRow.kind === "builtin" ? "Built-in" : selectedRow.kind[0].toUpperCase() + selectedRow.kind.slice(1)}</span></div>
          {selectedRow.kind !== "heading" && <>
            <label className="block text-[10px] font-medium text-slate-600">Note reference<input className="fld mt-1 h-7" maxLength={30} value={selectedRow.line.noteNo ?? ""} disabled={readOnly} placeholder="Optional" onChange={(event) => apply(updateRow(definition, statement, selectedRow.line.code, { noteNo: event.target.value || null }))} /></label>
            <label className="block text-[10px] font-medium text-slate-600">Drill-down detail<select className="fld mt-1 h-7" value={selectedRow.line.drillDepth ?? "NONE"} disabled={readOnly} onChange={(event) => apply(updateRow(definition, statement, selectedRow.line.code, { drillDepth: event.target.value as Def["lines"][number]["drillDepth"] }))}><option value="NONE">No detail</option><option value="GROUP">Account groups</option><option value="SUBGROUP">Subgroups</option><option value="LEDGER">Ledgers</option></select></label>
            <label className="flex items-center gap-2 text-[10px] text-slate-600"><input type="checkbox" checked={selectedRow.line.showWhenZero ?? false} disabled={readOnly} onChange={(event) => apply(updateRow(definition, statement, selectedRow.line.code, { showWhenZero: event.target.checked }))} />Show this line when zero</label>
          </>}
          {selectedRow.kind !== "heading" && <div className="rounded bg-slate-50 px-2.5 py-2"><div className="text-[9px] font-semibold uppercase tracking-wide text-slate-500">Saved preview amount</div><div className="mt-0.5 text-right font-mono text-sm tabular-nums text-slate-900">{money(values[selectedRow.line.code]) || "—"}</div><p className="mt-1 text-[9px] leading-4 text-slate-500">Amounts reflect the last saved layout. Save changes, then refresh to recalculate.</p></div>}
          {selectedRow.kind === "account" && <div className="border-t pt-2"><div className="mb-1 text-[10px] font-medium text-slate-600">Account mapping</div>{selectedMappings.length ? selectedMappings.map((mapping, index) => <div key={`${mapping.lineCode}:${index}`} className="mb-1 truncate rounded bg-blue-50 px-2 py-1 text-[10px] text-blue-900" title={mappingLabel(chart, mapping)}>{mappingLabel(chart, mapping)}</div>) : <p className="text-[10px] text-amber-700">No accounts mapped to this line yet.</p>}</div>}
          {selectedRow.kind === "total" && <div className="border-t pt-2 text-[10px] text-slate-500">Formula <span className="font-mono text-blue-800">{formulaText(definition, statement, selectedRow.line.code) || "Choose rows to calculate this total"}</span></div>}
        </div>
      </section>}

      {!readOnly && unplaced.length > 0 && <section className="overflow-hidden rounded border bg-white shadow-sm" aria-label="Accounts not on this statement">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-slate-50 px-3 py-2"><div><h3 className="text-xs font-semibold text-slate-700">Not placed yet</h3><p className="text-[10px] text-slate-500">Unmapped account groups and subgroups</p></div><button type="button" className="btn h-7" onClick={addAllUnplaced}><Plus size={13} /> Add all</button></div>
        <div className="border-b px-3 py-1.5 text-[10px] text-slate-600">Coverage <strong className="font-mono text-slate-900">{mappedAccountRows}/{accountRows.length}</strong> account rows mapped</div>
        <div className="max-h-[calc(100vh-18rem)] overflow-auto p-2 text-xs">
          {unplaced.map(({ group, subs, groupFree }) => <div key={group.id} className="mb-1.5 flex flex-wrap items-center gap-1.5">
            <button type="button" className="rounded border bg-slate-50 px-2 py-0.5 font-medium text-slate-700 hover:bg-blue-50" disabled={!groupFree} title="Add the whole group as one row" onClick={() => addOneGroup({ kind: "group", id: group.id })}>+ {group.name}</button>
            {subs.map((s) => <button key={s.id} type="button" className="rounded border border-dashed px-2 py-0.5 text-slate-600 hover:bg-blue-50" onClick={() => addOneGroup({ kind: "subgroup", id: s.id })}>+ {s.name}</button>)}
          </div>)}
        </div>
      </section>}
    </aside>}

    {buildDlg && <Overlay onClose={() => setBuildDlg(false)}><div className="border-b px-4 py-3"><h3 className="font-semibold text-slate-900">Build {title[statement]} from chart</h3><p className="mt-1 text-xs text-slate-500">Choose all groups or select the groups that should appear. Subgroups and ledgers remain available inside selected groups.</p></div><div className="max-h-[55vh] overflow-auto p-4"><div className="mb-3 flex gap-2"><button type="button" className="btn" onClick={() => setBuildGroups(chart.groups.filter((g) => (STATEMENT_TYPES[statement] ?? []).includes(g.type)).map((g) => g.id))}>Show all</button><button type="button" className="btn" onClick={() => setBuildGroups([])}>Clear</button></div><div className="space-y-1">{chart.groups.filter((g) => (STATEMENT_TYPES[statement] ?? []).includes(g.type)).map((g) => <label key={g.id} className="flex items-center gap-2 rounded border px-3 py-2 text-sm hover:bg-blue-50"><input type="checkbox" checked={buildGroups.includes(g.id)} onChange={(e) => setBuildGroups((cur) => e.target.checked ? [...cur, g.id] : cur.filter((id) => id !== g.id))} /><span className="font-medium">{g.code}</span><span>{g.name}</span></label>)}</div></div><div className="flex justify-end gap-2 border-t px-4 py-3"><button type="button" className="btn" onClick={() => setBuildDlg(false)}>Cancel</button><button type="button" className="btn btn-primary" disabled={!buildGroups.length} onClick={confirmBuild}><Sparkles size={14} />Build selected</button></div></Overlay>}
    {totalDlg && <TotalBuilder definition={definition} statement={statement} edit={totalDlg.edit} afterCode={totalDlg.after} values={values} onApply={apply} onClose={() => setTotalDlg(null)} />}
    {accountDlg && <AccountPicker definition={definition} statement={statement} chart={chart} addTo={accountDlg.addTo} afterCode={accountDlg.after} onApply={apply} onClose={() => setAccountDlg(null)} />}
  </section>;
}
