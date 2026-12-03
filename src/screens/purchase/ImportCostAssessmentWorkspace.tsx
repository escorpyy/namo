import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { parkRecord } from "../../lib/recordView";
import { useOpenRequest } from "../../lib/openRequest";
import { Calculator, Plus } from "lucide-react";
import { importAssessmentApi, purchaseApi, type PLookups } from "../../api";
import { useDialog } from "../../components/Dialog";
import { ContextChips, Pill, money } from "../../components/purchase/Bits";
import { EmptyList, WorkspaceTabs } from "../../components/purchase/WorkspaceTabs";
import { ShortcutsOverlay } from "../../components/ShortcutsOverlay";
import { useWorkspaceFocus } from "../../lib/workspaceFocus";
import { adToBs } from "../../lib/nepaliDate";
import ImportCostAssessmentEntry, { type AssessmentSnapshot, type Form, type ImportOption } from "./ImportCostAssessmentScreen";
import type { PurchaseScreenProps } from "./PurchaseOrderScreen";

// The Cost Assessment screen: a tab strip with the assessment list first and one tab per assessment being entered or viewed.
// Only the open tab is on screen; the others keep their document in a snapshot and come back exactly as they were left.

interface EntryTab { rev?: number; id: number; docId: number | null; title: string; dirty: boolean; initialForm?: Form }
type Active = "list" | number;
type Row = Record<string, any> & { id: number; assessmentNumber: string; state: string };

const LIST_HINTS = ["F3: New assessment", "Enter: Open", "Del: Delete draft", "/: Search", "Alt+, Alt+.: Tabs", "F1: Help"];
const LIST_HELP: [string, string][] = [
  ["F3 / Ctrl+N", "New assessment in a new tab"],
  ["Enter", "Open the highlighted assessment in its own tab (one already open is just shown)"],
  ["↑ / ↓", "Move through the list"],
  ["Delete", "Delete the highlighted draft assessment (asks first; applied ones cannot be deleted)"],
  ["/ or F4 or Ctrl+F", "Search the list"],
  ["Alt+, / Alt+.", "Previous / next tab"],
  ["Alt+W", "Close the open assessment tab"],
  ["F1 / ?", "This help"],
];
const tone = (state: string): "green" | "amber" | "slate" => (state === "APPLIED" ? "green" : state === "REVERSED" ? "amber" : "slate");
const STATES = [["", "All"], ["DRAFT", "Draft"], ["APPLIED", "Applied"], ["REVERSED", "Reversed"]] as const;
const COLS = "grid-cols-[120px_110px_minmax(120px,1.2fr)_minmax(100px,1fr)_110px_130px_140px]";

export default function ImportCostAssessmentWorkspace(p: PurchaseScreenProps) {
  const [lookups, setLookups] = useState<PLookups | null>(null);
  const [imports, setImports] = useState<ImportOption[]>([]);
  const [loadError, setLoadError] = useState("");
  const [all, setAll] = useState<Row[]>([]);
  const [listReady, setListReady] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [msg, setMsg] = useState<{ text: string; kind: "ok" | "err" | "info" }>({ text: "Loading…", kind: "info" });
  const searchRef = useRef<HTMLInputElement>(null);
  const dlg = useDialog();

  const refresh = useCallback(async () => {
    try {
      const [list, eligible] = await Promise.all([
        importAssessmentApi.list({ companyId: p.companyId, branchId: p.branchId, fiscalYear: p.fyCode }),
        importAssessmentApi.eligibleImports({ companyId: p.companyId, branchId: p.branchId, fiscalYear: p.fyCode }),
      ]);
      setAll(list.rows as Row[]); setImports(eligible.rows as ImportOption[]); setListReady(true); setMsg({ text: "Ready", kind: "info" });
    } catch (e) { setMsg({ text: (e as Error).message, kind: "err" }); void dlg.error((e as Error).message); }
  }, [p.companyId, p.branchId, p.fyCode, dlg]);
  useEffect(() => {
    let live = true;
    purchaseApi.lookups(p.companyId).then((l) => { if (live) setLookups(l); }).catch((e: Error) => { if (live) { setLoadError(e.message); void dlg.error(e.message, { title: "Could not load the assessment screen" }); } });
    return () => { live = false; };
  }, [p.companyId, dlg]);
  useEffect(() => { void refresh(); }, [refresh]);

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return all.filter((r) => (!statusFilter || r.state === statusFilter)
      && (!needle || [r.assessmentNumber, r.referenceNo, r.invoiceNumber].some((v) => String(v ?? "").toLowerCase().includes(needle))));
  }, [all, search, statusFilter]);
  const counts = useMemo(() => {
    const byState: Record<string, number> = { DRAFT: 0, APPLIED: 0, REVERSED: 0 };
    let net = 0;
    for (const r of all) { byState[r.state] = (byState[r.state] ?? 0) + 1; if (r.state === "APPLIED") net += Number(r.assessedNet ?? 0) || 0; }
    return { byState, net };
  }, [all]);

  // ---- tabs ----
  const [tabs, setTabs] = useState<EntryTab[]>([]);
  const [active, setActive] = useState<Active>("list");
  const { activate, forget } = useWorkspaceFocus(active, setActive);
  const tabsRef = useRef(tabs); tabsRef.current = tabs;

  // Delete on a highlighted row: only a draft can go, it must not be open in a tab, and the person is asked first.
  const deleteDraft = async (row: Row) => {
    const no = String(row.assessmentNumber);
    if (row.state !== "DRAFT") { void dlg.warning(`Assessment ${no} is ${row.state.toLowerCase()}; only a draft assessment can be deleted.`, { title: "Cannot delete" }); return; }
    if (tabsRef.current.some((t) => t.docId === row.id)) { void dlg.warning(`Assessment ${no} is open in a tab. Close that tab first.`, { title: "Cannot delete" }); return; }
    if (!(await dlg.confirm(`Delete draft assessment ${no}? This cannot be undone.`, { title: "Delete draft?", variant: "danger", confirmLabel: "Delete" }))) return;
    try { await importAssessmentApi.remove(row.id, p.companyId, p.userId); setMsg({ text: `Deleted ${no}`, kind: "ok" }); await refresh(); }
    catch (e) { void dlg.error((e as Error).message); }
  };
  const activeRef = useRef(active); activeRef.current = active;
  const nextId = useRef(1);
  const initialViewHandled = useRef(false);
  const snaps = useRef(new Map<number, MutableRefObject<AssessmentSnapshot | null>>());
  const snapOf = (id: number) => {
    let s = snaps.current.get(id);
    if (!s) { s = { current: null }; snaps.current.set(id, s); }
    return s;
  };
  const addTab = useCallback((t: Pick<EntryTab, "docId"> & Partial<Pick<EntryTab, "title" | "initialForm">>) => {
    const id = nextId.current++;
    setTabs((cur) => [...cur, { id, docId: t.docId, title: t.title ?? "New assessment", dirty: false, initialForm: t.initialForm }]);
    activate(id);
  }, [activate]);
  const openNew = useCallback((prefill?: Form) => addTab({ docId: null, initialForm: prefill }), [addTab]);
  const openDoc = useCallback((row: Row) => {
    const open = tabsRef.current.find((t) => t.docId === row.id);
    if (open) activate(open.id);
    else addTab({ docId: row.id, title: String(row.assessmentNumber) });
  }, [activate, addTab]);
  useEffect(() => {
    if (!listReady || initialViewHandled.current) return;
    initialViewHandled.current = true;
    if (tabsRef.current.length || activeRef.current !== "list") return;
    const firstRecord = all[0]; // the lists are newest-first: open the latest record
    if (firstRecord) openDoc(firstRecord);
  }, [all, listReady, openDoc]);
  const navigation = useRef(0);
  const navigateRecord = useCallback(async (id: number) => {
    const tabId = activeRef.current;
    if (typeof tabId !== "number") {
      const row = all.find((r) => r.id === id);
      if (row) openDoc(row);
      return;
    }
    const tab = tabsRef.current.find((t) => t.id === tabId);
    const row = rows.find((r) => r.id === id);
    if (!tab || !row || tab.docId === id) return;
    if (tab.dirty && !(await dlg.confirm(`Discard unsaved changes and open assessment ${row.assessmentNumber}?`, { title: "Discard unsaved changes?", variant: "warning", confirmLabel: "Discard", cancelLabel: "Stay here" }))) return;
    const request = ++navigation.current;
    try { // the record on screen stays until the next one has arrived
      const record = await importAssessmentApi.get(id, p.companyId);
      if (request !== navigation.current) return; // a later arrow press won
      parkRecord(id, record);
    } catch (e) { void dlg.error((e as Error).message); return; }
    const snapshot = snaps.current.get(tabId);
    if (snapshot) snapshot.current = null;
    setTabs((current) => current.map((t) => t.id === tabId ? { ...t, docId: id, rev: (t.rev ?? 0) + 1, title: row.assessmentNumber, dirty: false, initialForm: undefined } : t));
  }, [all, dlg, openDoc, rows]);
  useOpenRequest(p.openRequest, (id) => {
    const open = tabsRef.current.find((t) => t.docId === id);
    if (open) activate(open.id);
    else addTab({ docId: id, title: "Assessment" });
  });
  const closeTab = useCallback(async (id: number, force = false) => {
    if (!force && tabsRef.current.find((t) => t.id === id)?.dirty
      && !(await dlg.confirm("This assessment has unsaved changes. Close the tab and lose them?", { title: "Close this tab?", variant: "warning", confirmLabel: "Close tab", cancelLabel: "Keep editing" }))) return;
    const list = tabsRef.current, at = list.findIndex((t) => t.id === id); // read again: the tabs may have changed while the question was open
    if (at < 0) return;
    snaps.current.delete(id);
    forget(id);
    const rest = list.filter((t) => t.id !== id);
    if (activeRef.current === id) {
      const fallback = list[at - 1]?.id ?? list[at + 1]?.id;
      if (fallback) activate(fallback);
      else activate("list");
    }
    setTabs(rest);
  }, [activate, dlg, forget]);
  const onMeta = useCallback((id: number, meta: { title: string; dirty: boolean; docId: number | null }) => {
    setTabs((cur) => {
      let changed = false;
      const next = cur.map((t) => {
        if (t.id !== id || (t.title === meta.title && t.dirty === meta.dirty && t.docId === meta.docId)) return t;
        changed = true;
        return { ...t, ...meta };
      });
      return changed ? next : cur;
    });
  }, []);

  // the app asks before switching screen / company / branch / year: tell it whether any tab has unsaved work
  const anyDirty = tabs.some((t) => t.dirty);
  useEffect(() => { p.dirtyRef.current = anyDirty; });
  useEffect(() => () => { p.dirtyRef.current = false; }, []);
  useEffect(() => {
    if (!anyDirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [anyDirty]);

  // ---- shortcuts that belong to the tab strip ----
  const [help, setHelp] = useState(false);
  const helpRef = useRef(false);
  helpRef.current = help;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = ["INPUT", "TEXTAREA", "SELECT"].includes((e.target as HTMLElement).tagName);
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.code === "Comma" || e.code === "Period")) {
        e.preventDefault();
        const order: Active[] = tabsRef.current.map((t) => t.id);
        const at = order.indexOf(activeRef.current);
        if (order.length) activate(order[(at + (e.code === "Period" ? 1 : -1) + order.length) % order.length]);
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyW") {
        if (typeof activeRef.current === "number") { e.preventDefault(); closeTab(activeRef.current); }
      } else if (activeRef.current === "list") {
        const ctrl = e.ctrlKey || e.metaKey;
        if ((ctrl && e.key.toLowerCase() === "n") || e.key === "F3") { e.preventDefault(); openNew(); }
        else if (e.key === "F4" || (ctrl && e.key.toLowerCase() === "f") || (e.key === "/" && !typing)) { e.preventDefault(); searchRef.current?.focus(); }
        else if (e.key === "Escape" && helpRef.current) { e.preventDefault(); setHelp(false); }
        else if (e.key === "F1" || (e.key === "?" && !typing)) { e.preventDefault(); setHelp(!helpRef.current); }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activate, closeTab, openNew]);

  useEffect(() => {
    if (active === "list") p.setStatus({ mode: "view", count: all.length, shown: rows.length, message: msg.text, kind: msg.kind, hints: LIST_HINTS });
  }, [active, all.length, rows.length, msg, p.setStatus]);

  const calendar = p.calendar;
  const dateText = (v: unknown) => { const s = String(v ?? "").slice(0, 10); return calendar === "BS" ? (adToBs(s) ?? s) : s; };
  const activeTab = typeof active === "number" ? tabs.find((t) => t.id === active) : undefined;

  return (
    <main className="ledger flex min-h-0 min-w-0 flex-1 flex-col">
      <WorkspaceTabs ariaLabel="Cost assessment tabs" active={active}
        tabs={tabs} onSelect={activate} onClose={(id) => closeTab(id)} onNew={() => openNew()} newTitle="New assessment (F3)"
        navigation={{ ids: rows.map((r) => r.id).reverse(), currentId: activeTab?.docId ?? null, viewOnly: active === "list", onNavigate: (id) => void navigateRecord(id) }} />

      {loadError ? <p className="p-4 text-red-700">{loadError}</p>
        : !lookups ? <p className="p-4 text-slate-500">Loading…</p>
        : activeTab ? (
          <ImportCostAssessmentEntry key={`${activeTab.id}:${activeTab.rev ?? 0}`} {...p} tabId={activeTab.id} lookups={lookups} imports={imports} assessments={all} docId={activeTab.docId} initialForm={activeTab.initialForm}
            snapRef={snapOf(activeTab.id)} onMeta={onMeta} onNew={openNew} onClose={(id) => closeTab(id, true)} onChanged={() => void refresh()} />
        ) : (
          <section data-assessment-document className="flex min-h-0 flex-1 flex-col gap-4 px-6 py-5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <h1 className="lg-title">Cost assessments</h1>
              <ContextChips branchName={p.branchName} fyCode={p.fyCode} />
              <span className="flex-1" />
              <button type="button" className="btn btn-primary h-9 px-4" onClick={() => openNew()}><Plus size={15} /> New assessment <span className="kbd">F3</span></button>
            </div>
            <div className="lg-card lg-scroll min-h-0 flex-1 overflow-auto">
              <EmptyList icon={<Calculator size={20} />}
                title={!listReady ? (msg.kind === "err" ? msg.text : "Loading saved assessments…") : rows.length ? "No assessment open" : "No saved assessments yet"}
                hint={!listReady ? "The workspace will open in view mode when records are ready." : rows.length ? "Use the record arrows above to browse, or choose New to create an assessment." : "Choose New to assess the landed cost of an import bill."} />
            </div>
          </section>
        )}
      {help && active === "list" && <ShortcutsOverlay onClose={() => setHelp(false)} shortcuts={LIST_HELP} />}
    </main>
  );
}
