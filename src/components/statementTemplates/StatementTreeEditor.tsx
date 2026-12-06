import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Folder, GripVertical, List, Plus, RotateCw, Search, Sigma, Sparkles, Trash2, X } from "lucide-react";
import type { StatementTemplateDefinition as Def, StatementTemplateStatement as St } from "../../api";
import {
  SPECIALS, STATEMENT_TYPES, addAccountRow, addHeading, addSpecial, addTargets, autoBuild, availableTerms, canIndent, evaluateTerms, flatten, formulaText, indentRow, insertTotal,
  linesOf, mappingLabel, moveRow, moveRowTo, outdentRow, placedTargets, removeRow, removeTarget, setChildSign, setTerms, signOfChild, specialInUse, targetKeyOf, termsOf, toggleShowTotal,
  unplacedAccounts, updateRow, type Chart, type RowKind, type SpecialKey, type Target, type Term,
} from "../../lib/statementTree";
import { numberNotes } from "../../lib/statementNotes";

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
  /** A line to jump to, e.g. from its note. */
  focus: { code: string } | null;
  onOpenNote: (reference: string) => void;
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

export function StatementTreeEditor({ definition, statement, readOnly, chart, values, valuesNote, valuesBusy, onRefreshValues, onChange, focus, onOpenNote }: Props) {
  const rows = useMemo(() => flatten(definition, statement), [definition, statement]);
  const kindByCode = useMemo(() => new Map(rows.map((r) => [r.line.code, r.kind])), [rows]);
  const [pickedRow, setPickedRow] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [totalDlg, setTotalDlg] = useState<{ edit: string | null; after: string | null } | null>(null);
  const [accountDlg, setAccountDlg] = useState<{ addTo: string | null; after: string | null } | null>(null);
  const [buildDlg, setBuildDlg] = useState(false);
  const [buildGroups, setBuildGroups] = useState<number[]>([]);
  const [dragCode, setDragCode] = useState<string | null>(null);
  const [showUnplaced, setShowUnplaced] = useState(false);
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
  const apply = (next: Def) => onChange(next);
  const buildAndLinkNotes = (scope?: { groupIds?: number[] }) => numberNotes(autoBuild(definition, statement, chart, { ...scope, exactHierarchy: true })).def;
  useEffect(() => {
    if (!focus) return;
    setPickedRow(focus.code); setQuery("");
    setTimeout(() => document.querySelector(`[data-line-code="${CSS.escape(focus.code)}"]`)?.scrollIntoView({ block: "center" }), 0);
  }, [focus]);

  const buildFromChart = () => {
    if (rows.length && !window.confirm(`Replace the ${title[statement]} rows with a fresh layout built from your chart of accounts? Your current rows for this statement will be removed.`)) return;
    setBuildGroups(chart.groups.filter((g) => (STATEMENT_TYPES[statement] ?? []).includes(g.type)).map((g) => g.id));
    setBuildDlg(true);
  };
  const confirmBuild = () => { setPickedRow(null); apply(buildAndLinkNotes({ groupIds: buildGroups })); setBuildDlg(false); };
  useEffect(() => {
    if (!readOnly && !rows.length && chart.groups.length) apply(buildAndLinkNotes());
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
  const selectedBuiltinAccount = selectedMappings.some((m) => m.glSetupRole || m.accountFlag);
  const selectedParent = selectedRow?.line.parentCode ?? null;
  const selectedUnderRollup = !!selectedParent && kindByCode.get(selectedParent) === "rollup";
  const selectedSign = selectedRow && selectedUnderRollup ? signOfChild(definition, statement, selectedRow.line.code) : 1;
  const unplacedCount = unplaced.reduce((n, u) => n + (u.subs.length || (u.groupFree ? 1 : 0)), 0);
  const act = "btn h-8 justify-center text-[11px]";
  // The side panel is always there while editing, so picking a line never moves or re-wraps the statement.
  return <section className={`grid items-start gap-2 ${readOnly ? "" : "lg:grid-cols-[minmax(0,1fr)_280px]"}`} aria-label={`${title[statement]} layout`}>
    <div className="min-w-0 space-y-2">
    <div className="rounded border bg-white shadow-sm">
      <div className="flex flex-wrap items-center gap-2 rounded-t border-b bg-slate-50 px-3 py-2">
        {!readOnly && <>
          <button type="button" className="btn" title="Add accounts (Alt+A)" onClick={() => setAccountDlg({ addTo: null, after: selected })}><Plus size={14} /> Accounts</button>
          <button type="button" className="btn" title="Add a section (Alt+G)" onClick={newSection}><Folder size={14} /> Section</button>
          <button type="button" className="btn" title="Add a total (Alt+T)" onClick={() => setTotalDlg({ edit: null, after: selected })}><Sigma size={14} /> Total</button>
        </>}
        <label className="relative flex min-w-[160px] flex-1 items-center"><Search size={13} className="pointer-events-none absolute left-2 text-slate-400" /><input id="statement-line-search" data-statement-search className="fld h-8 pl-7" aria-label={`Search ${title[statement]} lines`} placeholder="Find a line ( / )" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        <button type="button" className={iconBtn} title={valuesNote || "Refresh amounts (Alt+R)"} aria-label="Refresh amounts" disabled={valuesBusy} onClick={onRefreshValues}><RotateCw size={14} className={`${valuesBusy ? "animate-spin" : ""} ${valuesNote ? "text-amber-700" : ""}`} /></button>
      </div>
      <div className="flex justify-between gap-2 bg-white px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
        <span>{title[statement]}</span><span className="truncate text-right normal-case tracking-normal">{valuesNote ? <span className="font-normal text-amber-700">{valuesNote}</span> : "Amount"}</span>
      </div>
    </div>

    {rows.length === 0 ? <div className="rounded border border-dashed bg-white p-8 text-center text-sm text-slate-500">
      <p>No rows yet for {title[statement]}.</p>
      {!readOnly && <button type="button" className="btn btn-primary mt-3" onClick={buildFromChart}><Sparkles size={14} /> Build it from my chart of accounts</button>}
    </div> : <div className="overflow-hidden rounded border bg-white" role="tree" aria-label={`${title[statement]} rows`}>
      {visibleRows.length ? visibleRows.map(({ line, depth, kind }) => {
        const sel = !readOnly && selected === line.code;
        const parentCode = line.parentCode ?? null;
        const less = !!parentCode && kindByCode.get(parentCode) === "rollup" && signOfChild(definition, statement, line.code) < 0;
        const maps = kind === "account" ? definition.mappings.filter((m) => m.statement === statement && m.lineCode === line.code) : [];
        const names = maps.map((m) => mappingLabel(chart, m));
        const detail = kind === "account" ? (names.length > 1 ? `${names.length} accounts` : names[0] ?? "No accounts yet") : kind === "total" ? `= ${formulaText(definition, statement, line.code) || "nothing chosen yet"}` : "";
        const amount = noteFor(line.code);
        const strong = kind === "heading" || kind === "rollup" || kind === "total";
        const roleClass = line.role === "MASTER_GROUP" ? "bg-slate-100 uppercase tracking-wide" : line.role === "ACCOUNT_GROUP_TOTAL" ? "border-t-2 bg-slate-50" : line.role === "MASTER_GROUP_TOTAL" ? "border-t-2 bg-blue-100 [border-bottom:3px_double_#94a3b8]" : strong ? "bg-slate-50" : "";
        return <div key={line.code} data-line-code={line.code} role="treeitem" aria-selected={sel} tabIndex={readOnly ? undefined : 0} draggable={!readOnly && !sel} onDragStart={() => setDragCode(line.code)} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); if (dragCode) apply(moveRowTo(definition, statement, dragCode, line.code)); setDragCode(null); }} onKeyDown={(event) => { if (!readOnly && event.key === "Enter" && event.target === event.currentTarget) setPickedRow(line.code); }} className={`flex h-9 items-center gap-2 border-b px-2 last:border-b-0 ${sel ? "bg-blue-50 ring-1 ring-inset ring-blue-400" : selected === line.code ? "bg-amber-100" : `${roleClass} ${readOnly ? "" : "cursor-pointer hover:bg-blue-50/60"}`}`} onClick={() => { if (!readOnly) setPickedRow(line.code); }}>
          <div className="flex min-w-0 flex-[3] items-center gap-1.5" style={{ paddingLeft: depth * 20 }}>
            {!readOnly && <GripVertical size={14} className="shrink-0 cursor-grab text-slate-300" aria-label="Drag to reorder" />}
            {sel ? <input className={`fld h-7 min-w-0 flex-1 ${strong ? "font-semibold" : ""}`} aria-label="Row name" maxLength={160} value={line.label} onChange={(e) => apply(updateRow(definition, statement, line.code, { label: e.target.value }))} />
              : <span className={`truncate text-[13px] text-slate-800 ${strong ? "font-semibold" : ""}`} title={line.label}>{less && <span className="mr-1 font-semibold text-rose-700" title="Subtracted from the section total">(−)</span>}{line.label}</span>}
          </div>
          <span className={`hidden min-w-0 flex-[2] truncate text-[11px] sm:block ${kind === "account" && !names.length ? "text-amber-700" : "text-slate-400"}`} title={kind === "account" ? names.join("\n") : detail}>{readOnly && kind === "account" ? "" : detail}</span>
          <div className="w-16 shrink-0 text-right">{line.noteNo && <button type="button" className="text-[11px] text-cyan-800 underline" title="Open this note" onClick={(e) => { e.stopPropagation(); onOpenNote(line.noteNo!.trim()); }}>Note {line.noteNo}</button>}</div>
          <div className="w-28 shrink-0 text-right text-xs tabular-nums text-slate-800" aria-label="Amount">{kind === "heading" ? "" : amount == null ? <span className="text-slate-300">—</span> : money(amount)}</div>
        </div>;
      }) : <div className="p-8 text-center text-sm text-slate-500">No statement lines match “{query}”. <button type="button" className="text-cyan-800 underline" onClick={() => setQuery("")}>Clear search</button></div>}
    </div>}

    </div>
    {!readOnly && <aside className="min-w-0 space-y-2 lg:sticky lg:top-0 lg:max-h-[calc(100vh-14rem)] lg:overflow-auto" aria-label="Statement inspector">
      {!selectedRow && <section className="rounded border border-dashed bg-white p-4 text-center text-xs text-slate-500">Click a line to rename, move or change it.<button type="button" className="mx-auto mt-3 flex items-center gap-1 text-[11px] text-cyan-800 hover:underline" onClick={buildFromChart}><Sparkles size={12} /> Rebuild from chart of accounts</button></section>}
      {selectedRow && <section className="overflow-hidden rounded border bg-white shadow-sm" aria-label="Selected line details">
        <div className="flex items-center justify-between gap-2 border-b bg-slate-50 px-3 py-2"><h3 className="truncate text-xs font-semibold text-slate-800" title={selectedRow.line.label}>{selectedRow.line.label}</h3><button type="button" className={iconBtn} aria-label="Close line details" onClick={() => setPickedRow(null)}><X size={14} /></button></div>
        <div className="space-y-3 p-3">
          <div className="grid grid-cols-2 gap-1.5">
            <button type="button" className={act} onClick={() => apply(moveRow(definition, statement, selectedRow.line.code, -1))}><ArrowUp size={13} />Move up</button>
            <button type="button" className={act} onClick={() => apply(moveRow(definition, statement, selectedRow.line.code, 1))}><ArrowDown size={13} />Move down</button>
            <button type="button" className={act} disabled={!selectedParent} onClick={() => apply(outdentRow(definition, statement, selectedRow.line.code))}><ChevronLeft size={13} />Move out</button>
            <button type="button" className={act} disabled={!canIndent(definition, statement, selectedRow.line.code)} title="Nest under the line above" onClick={() => apply(indentRow(definition, statement, selectedRow.line.code))}><ChevronRight size={13} />Move in</button>
          </div>
          {selectedRow.kind === "account" && <div>
            <div className="mb-1 text-[11px] font-medium text-slate-600">Accounts in this line</div>
            {selectedMappings.map((m, i) => <div key={i} className="mb-1 flex items-center gap-1 rounded bg-blue-50 px-2 py-1 text-[11px] text-blue-900"><span className="min-w-0 flex-1 truncate" title={mappingLabel(chart, m)}>{mappingLabel(chart, m)}</span><button type="button" aria-label={`Remove ${mappingLabel(chart, m)}`} className="shrink-0 hover:text-rose-700" onClick={() => apply(removeTarget(definition, statement, chart, selectedRow.line.code, m))}><X size={12} /></button></div>)}
            {!selectedMappings.length && <p className="mb-1 text-[11px] text-amber-700">No accounts yet.</p>}
            {!selectedBuiltinAccount && <button type="button" className={`${act} w-full`} onClick={() => setAccountDlg({ addTo: selectedRow.line.code, after: selectedRow.line.code })}><Plus size={13} />Add accounts</button>}
          </div>}
          {selectedRow.kind === "total" && <div className="text-[11px] text-slate-600"><p className="mb-1 break-words">= {formulaText(definition, statement, selectedRow.line.code) || "nothing chosen yet"}</p><button type="button" className={`${act} w-full`} onClick={() => setTotalDlg({ edit: selectedRow.line.code, after: null })}><Sigma size={13} />Change what it adds up</button></div>}
          {selectedUnderRollup && <label className="flex items-center gap-2 text-[11px] text-slate-700"><input type="checkbox" checked={selectedSign < 0} onChange={(e) => apply(setChildSign(definition, statement, selectedRow.line.code, e.target.checked ? -1 : 1))} />Subtract from the section total</label>}
          {(selectedRow.kind === "heading" || selectedRow.kind === "rollup") && <label className="flex items-center gap-2 text-[11px] text-slate-700"><input type="checkbox" checked={selectedRow.kind === "rollup"} onChange={() => apply(toggleShowTotal(definition, statement, selectedRow.line.code))} />Show a total for this section</label>}
          <label className="block text-[11px] text-slate-700">Note number<input className="fld mt-1 h-7" maxLength={16} value={selectedRow.line.noteNo ?? ""} placeholder="None" onChange={(event) => apply(updateRow(definition, statement, selectedRow.line.code, { noteNo: event.target.value || null }))} /></label>
          {selectedRow.kind !== "heading" && <>
            <label className="flex items-center gap-2 text-[11px] text-slate-700"><input type="checkbox" checked={selectedRow.line.showWhenZero ?? false} onChange={(event) => apply(updateRow(definition, statement, selectedRow.line.code, { showWhenZero: event.target.checked }))} />Show this line even when zero</label>
            <details className="text-[11px] text-slate-600"><summary className="cursor-pointer font-medium">More options</summary>
              <div className="mt-2 space-y-2">
                <label className="block">Detail shown under this line<select className="fld mt-1 h-7" value={selectedRow.line.drillDepth ?? "NONE"} onChange={(event) => apply(updateRow(definition, statement, selectedRow.line.code, { drillDepth: event.target.value as Def["lines"][number]["drillDepth"] }))}><option value="NONE">No detail</option><option value="GROUP">Account groups</option><option value="SUBGROUP">Subgroups</option><option value="LEDGER">Ledgers</option></select></label>
              </div>
            </details>
          </>}
          <button type="button" className={`${act} btn-danger w-full`} title="Lines under it move up" onClick={() => { if (window.confirm(`Delete “${selectedRow.line.label}”?`)) { apply(removeRow(definition, statement, selectedRow.line.code)); setPickedRow(null); } }}><Trash2 size={13} />Delete line</button>
        </div>
      </section>}

      {specials.length > 0 && <select className="fld h-8 w-full" value="" aria-label="Add a built-in row" onChange={(e) => { if (e.target.value) newSpecial(e.target.value as SpecialKey); }}><option value="">+ Add a built-in line…</option>{specials.map((s) => <option key={s.key} value={s.key} title={s.hint}>{s.label}</option>)}</select>}

      {unplacedCount > 0 && <section className="overflow-hidden rounded border border-amber-300 bg-white" aria-label="Accounts not on this statement">
        <button type="button" className="flex w-full items-center justify-between gap-2 bg-amber-50 px-3 py-2 text-left text-[11px] font-medium text-amber-900" aria-expanded={showUnplaced} onClick={() => setShowUnplaced((v) => !v)}><span>{unplacedCount} account group{unplacedCount === 1 ? "" : "s"} not on this statement</span><span className="underline">{showUnplaced ? "Hide" : "Show"}</span></button>
        {showUnplaced && <div className="p-2 text-xs">
          <button type="button" className={`${act} mb-2 w-full`} onClick={addAllUnplaced}><Plus size={13} /> Add all</button>
          {unplaced.map(({ group, subs, groupFree }) => <div key={group.id} className="mb-1.5 flex flex-wrap items-center gap-1.5">
            <button type="button" className="rounded border bg-slate-50 px-2 py-0.5 font-medium text-slate-700 hover:bg-blue-50" disabled={!groupFree} title="Add the whole group as one line" onClick={() => addOneGroup({ kind: "group", id: group.id })}>+ {group.name}</button>
            {subs.map((s) => <button key={s.id} type="button" className="rounded border border-dashed px-2 py-0.5 text-slate-600 hover:bg-blue-50" onClick={() => addOneGroup({ kind: "subgroup", id: s.id })}>+ {s.name}</button>)}
          </div>)}
        </div>}
      </section>}
    </aside>}

    {buildDlg && <Overlay onClose={() => setBuildDlg(false)}><div className="border-b px-4 py-3"><h3 className="font-semibold text-slate-900">Build {title[statement]} from chart</h3><p className="mt-1 text-xs text-slate-500">Choose all groups or select the groups that should appear. Subgroups and ledgers remain available inside selected groups.</p><p className="mt-1 text-xs text-cyan-800">Note numbers will be assigned automatically to the built account rows; existing note links are preserved.</p></div><div className="max-h-[55vh] overflow-auto p-4"><div className="mb-3 flex gap-2"><button type="button" className="btn" onClick={() => setBuildGroups(chart.groups.filter((g) => (STATEMENT_TYPES[statement] ?? []).includes(g.type)).map((g) => g.id))}>Show all</button><button type="button" className="btn" onClick={() => setBuildGroups([])}>Clear</button></div><div className="space-y-1">{chart.groups.filter((g) => (STATEMENT_TYPES[statement] ?? []).includes(g.type)).map((g) => <label key={g.id} className="flex items-center gap-2 rounded border px-3 py-2 text-sm hover:bg-blue-50"><input type="checkbox" checked={buildGroups.includes(g.id)} onChange={(e) => setBuildGroups((cur) => e.target.checked ? [...cur, g.id] : cur.filter((id) => id !== g.id))} /><span className="font-medium">{g.code}</span><span>{g.name}</span></label>)}</div></div><div className="flex justify-end gap-2 border-t px-4 py-3"><button type="button" className="btn" onClick={() => setBuildDlg(false)}>Cancel</button><button type="button" className="btn btn-primary" disabled={!buildGroups.length} onClick={confirmBuild}><Sparkles size={14} />Build selected + link notes</button></div></Overlay>}
    {totalDlg && <TotalBuilder definition={definition} statement={statement} edit={totalDlg.edit} afterCode={totalDlg.after} values={values} onApply={apply} onClose={() => setTotalDlg(null)} />}
    {accountDlg && <AccountPicker definition={definition} statement={statement} chart={chart} addTo={accountDlg.addTo} afterCode={accountDlg.after} onApply={apply} onClose={() => setAccountDlg(null)} />}
  </section>;
}
