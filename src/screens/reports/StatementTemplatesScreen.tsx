import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { Copy, Download, FilePlus2, FileUp, LoaderCircle, RotateCcw, Save, Settings2, Star, Trash2, Undo2 } from "lucide-react";
import {
  glSetupApi,
  masterApi,
  statementTemplatesApi,
  type StatementTemplate,
  type StatementTemplateDefinition,
  type StatementTemplateStatement,
  type StatementTemplateSummary,
} from "../../api";
import type { Row } from "../../lib/form";
import type { StatusInfo } from "../../types";
import { StatementDefinitionEditor } from "../../components/statementTemplates/StatementDefinitionEditor";
import { StatementTreeEditor } from "../../components/statementTemplates/StatementTreeEditor";
import { TREE_STATEMENTS, type Chart } from "../../lib/statementTree";
import type { StatementEngineLineResult } from "../../api";
import { StatementTemplateReport } from "../../components/statementTemplates/StatementTemplateReport";
import { StatementNotesEditor } from "../../components/statementTemplates/StatementNotesEditor";

const STATEMENTS: StatementTemplateStatement[] = ["PL", "BS", "CFS", "SCOE"];
const statementTitle: Record<StatementTemplateStatement, string> = { PL: "P&L", BS: "Balance Sheet", CFS: "Cash Flow", SCOE: "Changes in Equity" };
const blankDefinition = (): StatementTemplateDefinition => ({ lines: [], formulas: [], mappings: [], notes: [] });
function definitionFrom(template: StatementTemplate): StatementTemplateDefinition {
  return {
    lines: template.lines.map(({ statement, code, label, parentCode, sortOrder, axis, lineType, nature, role, allowedTypes, noteNo, drillDepth, showWhenZero }) => ({ statement, code, label, parentCode, sortOrder, axis, lineType, nature, role, allowedTypes, noteNo, drillDepth, showWhenZero })),
    formulas: template.formulas.map(({ statement, lineCode, termCode, sign, sortOrder }) => ({ statement, lineCode, termCode, sign, sortOrder })),
    mappings: template.mappings.map(({ statement, lineCode, accountGroupId, accountSubGroupId, generalLedgerId, glSetupRole, fallbackGeneralLedgerId, accountFlag, cfsSource, movementKind, sortOrder }) => ({ statement, lineCode, accountGroupId, accountSubGroupId, generalLedgerId, glSetupRole, fallbackGeneralLedgerId, accountFlag, cfsSource, movementKind, sortOrder })),
    notes: template.notes.map(({ reference, title, sortOrder, ledgers }) => ({ reference, title, sortOrder, ledgers: ledgers.map(({ name, currentValue, previousValue, sortOrder: ledgerSortOrder }) => ({ name, currentValue, previousValue, sortOrder: ledgerSortOrder })) })),
  };
}
function snapshot(name: string, description: string, definition: StatementTemplateDefinition) { return JSON.stringify({ name, description, definition }); }

export default function StatementTemplatesScreen(p: {
  companyId: number; branchId: number; branchName: string; userId: number; companyName: string; fyCode: string; fyStart: string; fyEnd: string;
  setStatus: (status: StatusInfo) => void; dirtyRef: MutableRefObject<boolean>;
}) {
  const [templates, setTemplates] = useState<StatementTemplateSummary[]>([]);
  const [selectedId, setSelectedId] = useState(0);
  const [template, setTemplate] = useState<StatementTemplate | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [definition, setDefinition] = useState<StatementTemplateDefinition>(blankDefinition());
  const [savedSnapshot, setSavedSnapshot] = useState("");
  const [activeStatement, setActiveStatement] = useState<StatementTemplateStatement>("PL");
  const [tab, setTab] = useState<"definition" | "notes" | "report">("definition");
  const [lookups, setLookups] = useState<{ groups: Row[]; subgroups: Row[]; chartLedgers: Row[]; ledgers: Awaited<ReturnType<typeof glSetupApi.get>>["ledgers"]; roles: Awaited<ReturnType<typeof glSetupApi.get>>["roles"] }>({ groups: [], subgroups: [], chartLedgers: [], ledgers: [], roles: [] });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [lookupWarning, setLookupWarning] = useState("");
  const [editorMode, setEditorMode] = useState<"simple" | "advanced">("simple");
  const [values, setValues] = useState<Record<string, string | null>>({});
  const [valuesBusy, setValuesBusy] = useState(false);
  const [valuesError, setValuesError] = useState("");
  const [history, setHistory] = useState<StatementTemplateDefinition[]>([]);
  const [editing, setEditing] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const chart = useMemo<Chart>(() => ({
    groups: lookups.groups.map((g) => ({ id: g.id, code: String(g.code ?? ""), name: String(g.description ?? g.name ?? g.code ?? ""), type: g.type })).filter((g) => g.type),
    subgroups: lookups.subgroups.map((s) => ({ id: s.id, code: String(s.code ?? ""), name: String(s.description ?? s.name ?? s.code ?? ""), groupId: Number(s.accountGroupId) })),
    ledgers: lookups.chartLedgers.map((l) => ({ id: l.id, code: String(l.code ?? ""), name: String(l.name ?? l.description ?? l.code ?? ""), groupId: Number(l.accountGroupId), subgroupId: l.accountSubGroupId == null ? null : Number(l.accountSubGroupId), type: lookups.groups.find((g) => Number(g.id) === Number(l.accountGroupId))?.type })).filter((l) => l.type),
  }), [lookups.groups, lookups.subgroups, lookups.chartLedgers]);
  const currentSnapshot = snapshot(name, description, definition);
  const dirty = !!savedSnapshot && !!template && !template.isSystem && currentSnapshot !== savedSnapshot;
  const activeLineCount = useMemo(() => definition.lines.filter((line) => line.statement === activeStatement).length, [definition.lines, activeStatement]);

  const reloadList = async (preferredId?: number) => {
    const result = await statementTemplatesApi.list(p.companyId);
    setTemplates(result);
    const nextId = preferredId && result.some((row) => row.id === preferredId) ? preferredId : result.find((row) => row.isDefault)?.id ?? result[0]?.id ?? 0;
    setSelectedId(nextId);
  };

  useEffect(() => {
    let live = true;
    setLoading(true); setError("");
    setLookupWarning("");
    Promise.allSettled([
      masterApi("account-groups").list(p.companyId),
      masterApi("account-sub-groups").list(p.companyId),
      masterApi("general-ledger").list(p.companyId),
      glSetupApi.get(p.companyId),
    ]).then(([groupsResult, subgroupsResult, ledgerResult, setupResult]) => {
      if (!live) return;
      const groups = groupsResult.status === "fulfilled" ? groupsResult.value : [];
      const subgroups = subgroupsResult.status === "fulfilled" ? subgroupsResult.value : [];
      const chartLedgers = ledgerResult.status === "fulfilled" ? ledgerResult.value : [];
      const setup = setupResult.status === "fulfilled" ? setupResult.value : { ledgers: [], roles: [] };
      const failures = [groupsResult, subgroupsResult, ledgerResult, setupResult].filter((result) => result.status === "rejected").length;
      setLookupWarning(failures ? `Template management is available, but ${failures} mapping lookup${failures === 1 ? " is" : "s are"} unavailable. Some selector lists may be incomplete.` : "");
      setLookups({ groups, subgroups, chartLedgers, ledgers: setup.ledgers, roles: setup.roles });
    });
    statementTemplatesApi.list(p.companyId).then((list) => {
      if (!live) return;
      setTemplates(list);
      setSelectedId((current) => current && list.some((row) => row.id === current) ? current : list.find((row) => row.isDefault)?.id ?? list[0]?.id ?? 0);
    }).catch((e: Error) => { if (live) setError(e.message || "Could not load statement templates."); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [p.companyId]);

  useEffect(() => {
    let live = true;
    if (!selectedId) { setTemplate(null); setName(""); setDescription(""); setDefinition(blankDefinition()); setSavedSnapshot(""); return; }
    setLoading(true); setError("");
    statementTemplatesApi.get(p.companyId, selectedId).then((result) => {
      if (!live) return;
      const nextDefinition = definitionFrom(result);
      setTemplate(result); setName(result.name); setDescription(result.description ?? ""); setDefinition(nextDefinition); setSavedSnapshot(snapshot(result.name, result.description ?? "", nextDefinition)); setHistory([]); setEditing(false);
    }).catch((e: Error) => { if (live) { setTemplate(null); setError(e.message || "Could not load this template."); } })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [p.companyId, selectedId]);

  useEffect(() => { p.dirtyRef.current = dirty; return () => { p.dirtyRef.current = false; }; }, [dirty, p.dirtyRef]);
  useEffect(() => {
    p.setStatus({ mode: dirty ? "edit" : "view", count: templates.length, shown: templates.length, message: error || (loading ? "Loading statement templates…" : dirty ? "Unsaved template changes" : lookupWarning || (template ? `${template.name} ready` : "No statement templates configured")), kind: error ? "err" : dirty || lookupWarning ? "warn" : "info", hints: ["Custom templates only can be edited", "PL and BS reports are available"] });
  }, [dirty, error, loading, lookupWarning, template, templates.length, p.setStatus]);

  const loadValues = async (templateId: number, statement: StatementTemplateStatement) => {
    if (statement !== "PL" && statement !== "BS") { setValues({}); setValuesError(""); return; }
    setValuesBusy(true); setValuesError("");
    try {
      const report = await statementTemplatesApi.report({ companyId: p.companyId, templateId, statement, branchId: p.branchId, fiscalYear: p.fyCode, from: p.fyStart, to: p.fyEnd });
      const next: Record<string, string | null> = {};
      const walk = (items: StatementEngineLineResult[]) => items.forEach((row) => { next[row.code] = row.amount; walk(row.children); });
      walk(report.rows);
      setValues(next);
    } catch (e) { setValues({}); setValuesError((e as Error).message || "Could not load amounts."); }
    finally { setValuesBusy(false); }
  };
  useEffect(() => {
    if (!template || tab !== "definition" || editorMode !== "simple") return;
    void loadValues(template.id, activeStatement);
    // Amounts follow the saved layout; edits in progress do not refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [template?.id, savedSnapshot, activeStatement, tab, editorMode, p.branchId, p.fyCode]);

  const openTemplate = (id: number) => {
    if (id === selectedId) return;
    if (dirty && !window.confirm("Discard unsaved template changes and open another template?")) return;
    setSelectedId(id); setTab("definition"); setActiveStatement("PL");
  };
  const createTemplate = async () => {
    if (dirty) return;
    const nextName = window.prompt("Name for the new statement template:", "New statement template");
    if (!nextName?.trim()) return;
    setBusy(true); setError("");
    try {
      const created = await statementTemplatesApi.create(p.companyId, p.userId, nextName.trim());
      await reloadList(created.id);
    } catch (e) { setError((e as Error).message || "Could not create the template."); }
    finally { setBusy(false); }
  };
  const copyTemplate = async () => {
    if (!template || dirty) return;
    const nextName = window.prompt("Name for the copied template:", `${template.name} copy`);
    if (!nextName?.trim()) return;
    setBusy(true); setError("");
    try {
      const copied = await statementTemplatesApi.copy(p.companyId, p.userId, template.id, nextName.trim());
      await reloadList(copied.id);
    } catch (e) { setError((e as Error).message || "Could not copy the template."); }
    finally { setBusy(false); }
  };
  const save = async () => {
    if (!template || template.isSystem || busy) return;
    if (!name.trim()) { setError("Template name is required."); return; }
    setBusy(true); setError("");
    try {
      if (JSON.stringify(definition) !== JSON.stringify(definitionFrom(template))) await statementTemplatesApi.replaceDefinition(p.companyId, p.userId, template.id, definition);
      if (name !== template.name || description !== (template.description ?? "")) await statementTemplatesApi.update(p.companyId, p.userId, template.id, { name: name.trim(), description: description || null });
      const [fresh, list] = await Promise.all([statementTemplatesApi.get(p.companyId, template.id), statementTemplatesApi.list(p.companyId)]);
      const freshDefinition = definitionFrom(fresh);
      setTemplate(fresh); setTemplates(list); setName(fresh.name); setDescription(fresh.description ?? ""); setDefinition(freshDefinition); setSavedSnapshot(snapshot(fresh.name, fresh.description ?? "", freshDefinition));
      setEditing(false);
    } catch (e) { setError((e as Error).message || "Could not save template changes."); }
    finally { setBusy(false); }
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      const target = event.target as HTMLElement | null;
      const editing = !!target?.closest("input,textarea,select,[contenteditable='true']");
      if ((event.ctrlKey || event.metaKey) && key === "s") {
        event.preventDefault(); void save(); return;
      }
      if (editing || !event.altKey) return;
      const statementIndex = ["1", "2", "3", "4"].indexOf(event.key);
      if (statementIndex >= 0) { event.preventDefault(); setTab("definition"); setActiveStatement(STATEMENTS[statementIndex]); return; }
      if (key === "p") { event.preventDefault(); setTab("report"); return; }
      if (key === "n") { event.preventDefault(); setTab("notes"); return; }
      if (key === "l") { event.preventDefault(); setTab("definition"); setEditorMode("simple"); return; }
      if (key === "a") { event.preventDefault(); setTab("definition"); setEditorMode("advanced"); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const discardChanges = () => {
    if (!template || !dirty) return;
    const original = definitionFrom(template);
    setName(template.name); setDescription(template.description ?? ""); setDefinition(original);
    setSavedSnapshot(snapshot(template.name, template.description ?? "", original)); setHistory([]); setError(""); setEditing(false);
  };
  const applyDefinition = (next: StatementTemplateDefinition) => {
    if (JSON.stringify(next) === JSON.stringify(definition)) return;
    setHistory((items) => [...items.slice(-39), definition]);
    setDefinition(next);
  };
  const undoDefinition = () => {
    const previous = history[history.length - 1];
    if (!previous) return;
    setHistory((items) => items.slice(0, -1));
    setDefinition(previous);
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "z" || target?.matches("input,textarea,select")) return;
      event.preventDefault(); undoDefinition();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const downloadFile = (filename: string, contents: string, type: string) => {
    const url = URL.createObjectURL(new Blob([contents], { type }));
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = filename; anchor.click(); URL.revokeObjectURL(url);
  };
  const exportJson = () => downloadFile(
    `${(template?.name || "statement-template").replace(/[^\w-]+/g, "-").toLowerCase()}.json`,
    JSON.stringify({ name, description, definition }, null, 2), "application/json",
  );
  const exportCsv = () => {
    const quote = (value: string) => /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
    const rows = [["Statement", "Code", "Particulars", "Type", "Parent", "Note", "Drill down"], ...definition.lines.map((line) => [
      line.statement, line.code, line.label, line.lineType, line.parentCode ?? "", line.noteNo ?? "", line.drillDepth ?? "NONE",
    ])];
    downloadFile(`${(template?.name || "statement-template").replace(/[^\w-]+/g, "-").toLowerCase()}.csv`, rows.map((row) => row.map(quote).join(",")).join("\n"), "text/csv");
  };
  const importJson = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const imported = parsed.definition ?? parsed;
        if (!imported || !Array.isArray(imported.lines) || !Array.isArray(imported.formulas) || !Array.isArray(imported.mappings)) throw new Error("That file is not a statement template export.");
        applyDefinition({ ...imported, notes: Array.isArray(imported.notes) ? imported.notes : [] } as StatementTemplateDefinition);
        if (typeof parsed.name === "string" && parsed.name.trim()) setName(parsed.name);
        if (typeof parsed.description === "string") setDescription(parsed.description);
        setError("");
      } catch (e) { setError((e as Error).message || "That file is not a statement template export."); }
    };
    reader.readAsText(file);
  };
  const setDefault = async () => {
    if (!template || template.isDefault || busy) return;
    setBusy(true); setError("");
    try { await statementTemplatesApi.setDefault(p.companyId, p.userId, template.id); await reloadList(template.id); }
    catch (e) { setError((e as Error).message || "Could not set the default template."); }
    finally { setBusy(false); }
  };
  const toggleActive = async () => {
    if (!template || template.isSystem || busy) return;
    if (dirty) { setError("Save or discard your edits before changing template status."); return; }
    setBusy(true); setError("");
    try {
      const updated = await statementTemplatesApi.update(p.companyId, p.userId, template.id, { isActive: !template.isActive });
      await reloadList(updated.id);
    } catch (e) { setError((e as Error).message || "Could not update template status."); }
    finally { setBusy(false); }
  };
  const deleteTemplate = async () => {
    if (!template || template.isSystem || busy) return;
    if (dirty) { setError("Save or discard your edits before deleting this template."); return; }
    if (!window.confirm(`Delete “${template.name}”? Its lines, formulas, and mappings will also be deleted.`)) return;
    setBusy(true); setError("");
    try { await statementTemplatesApi.remove(p.companyId, p.userId, template.id); await reloadList(); }
    catch (e) { setError((e as Error).message || "Could not delete the template."); }
    finally { setBusy(false); }
  };

  const [showDetails, setShowDetails] = useState(false);
  const tabBtn = (active: boolean) => `statement-designer-tab flex items-center gap-2 border-b-2 px-3 py-2 text-xs font-semibold transition-colors ${active ? "border-cyan-700 bg-white text-slate-900" : "border-transparent text-slate-500 hover:bg-white/70 hover:text-slate-800"}`;
  const readOnlyTemplate = !template || template.isSystem || !template.isActive || busy || !editing;

  // Layout: ~10-15% of the page is controls (one toolbar row + one tab row); everything else is the statement format itself.
  return <main className="ledger statement-designer flex min-h-0 min-w-0 flex-1 flex-col" aria-label="Statement Templates">
    <header className="statement-designer-top flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2">
      <div className="statement-designer-brand"><span className="statement-designer-mark" aria-hidden="true">ƒ</span><h1>Statement Designer</h1></div>
      <select aria-label="Statement template" className="fld h-8 w-64 max-w-full" value={selectedId || ""} disabled={loading && !templates.length} onChange={(e) => openTemplate(Number(e.target.value))}>
        {!templates.length && <option value="">No templates</option>}
        {templates.map((row) => <option key={row.id} value={row.id}>{row.name}{row.isSystem ? " · System" : ""}{row.isDefault ? " · Default" : ""}{!row.isActive ? " · Inactive" : ""}</option>)}
      </select>
      {template && <span className="flex items-center gap-1">
        {template.isSystem && <span className="rounded bg-purple-100 px-1.5 py-0.5 text-[10px] font-semibold text-purple-800">System · read-only</span>}
        {template.isDefault && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">Default</span>}
        {!template.isActive && <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">Inactive</span>}
        {dirty && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">Unsaved changes</span>}
      </span>}
      <span className="hidden text-[11px] text-slate-500 2xl:inline">{p.companyName} · {p.branchName} · FY {p.fyCode}</span>
      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        <button type="button" className="btn" disabled={!history.length || busy} title="Undo the last layout change" onClick={undoDefinition}><Undo2 size={14} />Undo</button>
        <button type="button" className="btn" disabled={!template || busy} onClick={exportCsv}><Download size={14} />Export CSV</button>
        <button type="button" className="btn" disabled={!template || busy} onClick={exportJson}><Download size={14} />Export JSON</button>
        <button type="button" className="btn" disabled={busy || readOnlyTemplate} onClick={() => fileRef.current?.click()}><FileUp size={14} />Import JSON</button>
        <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) importJson(file); }} />
        <button type="button" className="btn" disabled={busy || loading || dirty} title={dirty ? "Save or discard changes first." : "Create a blank company template"} onClick={() => void createTemplate()}><FilePlus2 size={14} />New</button>
        {template && <button type="button" className="btn" disabled={busy || loading || dirty} title="Copy this template" onClick={() => void copyTemplate()}><Copy size={14} />{template.isSystem ? "Save as copy" : "Copy"}</button>}
        {template && !template.isDefault && template.isActive && <button type="button" className="btn" disabled={busy || dirty} onClick={() => void setDefault()}><Star size={14} />Set default</button>}
        {template && !template.isSystem && <button type="button" className="btn" disabled={busy || dirty} onClick={() => void toggleActive()}><Settings2 size={14} />{template.isActive ? "Deactivate" : "Activate"}</button>}
        {template && !template.isSystem && <button type="button" className="btn" aria-expanded={showDetails} onClick={() => setShowDetails((v) => !v)}>Rename</button>}
        {template && !template.isSystem && <button type="button" className="btn btn-danger" disabled={busy || loading || dirty} title={dirty ? "Save or discard changes first." : "Delete custom template"} onClick={() => void deleteTemplate()}><Trash2 size={14} />Delete</button>}
        {template && editing && <button type="button" className="btn" disabled={!dirty || busy || template.isSystem} title="Discard draft changes and restore the last saved template" onClick={discardChanges}><RotateCcw size={14} />Reset draft</button>}
        {template && !template.isSystem && <button type="button" className="btn btn-primary" disabled={busy || !template.isActive} title={editing ? (dirty ? "Save the statement template" : "Exit edit mode") : "Enable editing for this statement template"} onClick={() => { if (!editing) setEditing(true); else if (dirty) void save(); else setEditing(false); }}><Save size={14} />{busy ? "Saving…" : editing ? (dirty ? "Save" : "Done") : "Edit"}</button>}
      </div>
    </header>
    {error && <div role="alert" className="mx-3 mt-2 shrink-0 rounded border border-rose-200 bg-rose-50 px-3 py-1.5 text-sm text-rose-700">{error}</div>}
    {lookupWarning && <div role="status" className="mx-3 mt-2 shrink-0 rounded border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-900">{lookupWarning}</div>}
    {template && !template.isSystem && showDetails && <section className="grid shrink-0 gap-2 border-b bg-white px-3 py-2 md:grid-cols-[minmax(180px,0.7fr)_minmax(280px,1.3fr)]">
      <label className="text-xs font-medium text-slate-600">Template name<input className="fld mt-1" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label className="text-xs font-medium text-slate-600">Description<input className="fld mt-1" maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional purpose or reporting basis" /></label>
    </section>}

    {loading && !template ? <div className="m-3 rounded border bg-white p-8 text-center text-sm text-slate-500"><LoaderCircle className="mr-2 inline animate-spin" size={16} />Loading template…</div>
      : !template ? <div className="m-3 rounded border border-dashed bg-white p-10 text-center text-sm text-slate-500">Select a template or create a new one.</div> : <>
      <nav className="statement-designer-tabs flex shrink-0 flex-wrap items-center gap-1 border-b px-3" aria-label="Statement design workflow">
        <button type="button" className={tabBtn(tab === "definition")} onClick={() => setTab("definition")}>Layout</button>
        <button type="button" className={tabBtn(tab === "notes")} onClick={() => setTab("notes")}>Notes to Accounts <span className="rounded bg-slate-100 px-1.5 text-[10px]">{definition.notes.length}</span></button>
        <button type="button" className={tabBtn(tab === "report")} onClick={() => setTab("report")}>Preview &amp; validate</button>
        <span className={`ml-auto hidden rounded px-2 py-1 text-[10px] font-medium sm:inline ${dirty ? "bg-amber-100 text-amber-800" : "bg-emerald-50 text-emerald-800"}`} role="status">{dirty ? "Draft · unsaved changes" : template.isSystem ? "System template · read-only" : "Saved template"}</span>
        {tab === "definition" && <>
          <span className="mx-2 h-4 w-px bg-slate-300" aria-hidden />
          {STATEMENTS.map((statement) => <button key={statement} type="button" className={`statement-designer-subtab rounded px-2.5 py-1 text-xs font-medium ${activeStatement === statement ? "is-active" : "text-slate-600 hover:bg-slate-200"}`} onClick={() => setActiveStatement(statement)}>{statementTitle[statement]}<span className="ml-1.5 rounded px-1">{definition.lines.filter((line) => line.statement === statement).length}</span></button>)}
          {TREE_STATEMENTS.includes(activeStatement)
            ? <span className="ml-auto flex items-center gap-1 py-1 text-[11px]">
              <button type="button" className={`rounded px-2 py-0.5 font-medium ${editorMode === "simple" ? "bg-blue-800 text-white" : "border bg-white text-slate-600 hover:bg-slate-100"}`} title="Arrange rows visually and map account groups, subgroups, and ledgers" onClick={() => setEditorMode("simple")}>Visual layout</button>
              <button type="button" className={`rounded px-2 py-0.5 font-medium ${editorMode === "advanced" ? "bg-blue-800 text-white" : "border bg-white text-slate-600 hover:bg-slate-100"}`} title="Edit codes, formulas, mappings, and advanced line settings" onClick={() => setEditorMode("advanced")}>Advanced setup</button>
            </span>
            : <span className="ml-auto px-2 text-[10px] text-slate-500">Cash Flow and Changes in Equity use the line form for now</span>}
        </>}
      </nav>
      <div className="lg-scroll min-h-0 flex-1 overflow-auto p-2">
        {tab === "notes"
          ? <StatementNotesEditor definition={definition} readOnly={readOnlyTemplate} onChange={applyDefinition} onGoToLine={(statement, code) => { setTab("definition"); setActiveStatement(statement as StatementTemplateStatement); setEditorMode("advanced"); setTimeout(() => document.querySelector(`[data-line-code="${CSS.escape(code)}"]`)?.scrollIntoView({ block: "center" }), 0); }} />
          : tab === "definition"
          ? (TREE_STATEMENTS.includes(activeStatement) && editorMode === "simple"
            ? <StatementTreeEditor definition={definition} statement={activeStatement} readOnly={readOnlyTemplate} chart={chart} values={values} valuesBusy={valuesBusy}
                valuesNote={valuesError ? `Amounts unavailable: ${valuesError}` : dirty ? "Amounts are from the last saved layout" : ""}
                onRefreshValues={() => void loadValues(template.id, activeStatement)} onChange={applyDefinition} />
            : <StatementDefinitionEditor definition={definition} statement={activeStatement} readOnly={readOnlyTemplate} lookups={lookups} onChange={applyDefinition} />)
          : template.isActive
            ? <StatementTemplateReport key={`${template.id}:${p.branchId}:${p.fyCode}`} companyId={p.companyId} templateId={template.id} branchId={p.branchId} branchName={p.branchName} fyCode={p.fyCode} fyStart={p.fyStart} fyEnd={p.fyEnd} />
            : <div className="rounded border border-dashed bg-white p-8 text-center text-sm text-slate-500">Inactive templates cannot run new reports. Activate this template to preview it.</div>}
      </div>
    </>}
  </main>;
}
