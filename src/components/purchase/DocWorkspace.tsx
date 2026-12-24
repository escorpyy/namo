import { useDraftAutosave } from "../../shell/useDraftAutosave";
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { RecordCount, parkRecord } from "../../lib/recordView";
import { useOpenRequest, type OpenRequest } from "../../lib/openRequest";
import { Plus, Search } from "lucide-react";
import { flushSync } from "react-dom";
import { useDialog } from "../Dialog";
import { ShortcutsOverlay } from "../ShortcutsOverlay";
import { useOnMasterChanged } from "../../lib/masterEvents";
import { useWorkspaceFocus } from "../../lib/workspaceFocus";
import type { MsgKind, StatusInfo } from "../../types";
import { ContextChips } from "./Bits";
import { EmptyList, WorkspaceTabs } from "./WorkspaceTabs";
import type { DocSnapshot } from "../../screens/purchase/useDocScreen";

// A workspace for any document type: the earliest saved record opens in view mode; New is always an explicit action.
// Only the open tab is on screen; the others keep their document in a snapshot and come back exactly as they were left.
// (The Purchase Bill and Journal Voucher workspaces predate this and carry their own copy of the same behaviour.)

export interface WorkspaceCtx {
  companyId: number; branchId: number; userId: number; branchName: string; fyCode: string; calendar: "BS" | "AD";
  setStatus: (s: StatusInfo) => void; dirtyRef: MutableRefObject<boolean>; externalMessage: { text: string; n: number } | null;
  openRequest?: OpenRequest | null; // another screen asked for one record to be opened here (in view mode)
}

// What the workspace hands to the entry component that draws one tab.
export interface EntryTabProps<F extends object, L> {
  tabId: number;
  lookups: L;
  docId: number | null;
  initialForm?: F;
  hookSnapRef: MutableRefObject<DocSnapshot<F> | null>;
  externalMessage: { text: string; n: number } | null;
  onMeta: (tabId: number, meta: { title: string; dirty: boolean; docId: number | null }) => void;
  onNew: (prefill?: F) => void;
  /** open another document of this screen in its own tab (one already open is just shown) */
  onOpenDoc?: (id: number) => void;
  onClose: (tabId: number) => void;
  onListChanged: () => void;
}

export interface WorkspaceColumn<R> { header: ReactNode; align?: "right"; cell: (row: R, dateText: (v: unknown) => string) => ReactNode }

export interface DocWorkspaceConfig<F extends object, R extends { id: number }, L> {
  plural: string;                       // "Purchase orders"
  singular: string;                     // "order"
  tabsLabel: string;                    // aria label of the tab strip
  icon: ReactNode;                      // shown when the list is empty
  grid: string;                         // tailwind grid-cols class shared by the header and every row
  minWidth: string;                     // tailwind min-w class
  columns: WorkspaceColumn<R>[];
  numberOf: (r: R) => string;           // the document number shown on its tab
  stateOf: (r: R) => string;
  deletableStates: string[];            // only these can be deleted from the list
  cannotDeleteText?: (no: string, state: string) => string;
  statusOptions: { value: string; label: string }[];
  searchPlaceholder: string;
  loadLookups: (companyId: number) => Promise<L>;
  list: (q: { companyId: number; branchId: number; fiscalYear: string; status?: string; search?: string; limit?: number }) => Promise<{ rows: R[]; total: number }>;
  get: (id: number, companyId: number) => Promise<unknown>;   // one saved record, as the entry screen reads it
  remove: (id: number, companyId: number, userId: number) => Promise<unknown>;
}

interface EntryTab<F extends object> { rev?: number; id: number; docId: number | null; title: string; dirty: boolean; initialForm?: F }
type Active = "list" | number;

// A request from another screen to open a new, pre-filled document (e.g. "Create Invoice" on a challan). Acted on once per n.
let consumedSeed = 0;
export interface NewSeed<F, L> { n: number; build: (lookups: L) => Promise<F> }

export default function DocWorkspace<F extends object, R extends { id: number }, L>({ cfg, ctx, renderEntry, seed }: {
  cfg: DocWorkspaceConfig<F, R, L>; ctx: WorkspaceCtx; renderEntry: (e: EntryTabProps<F, L>) => ReactNode; seed?: NewSeed<F, L> | null;
}) {
  const { singular, plural } = cfg;
  const Singular = singular.charAt(0).toUpperCase() + singular.slice(1);
  const [lookups, setLookups] = useState<L | null>(null);
  const [loadError, setLoadError] = useState("");
  const dlg = useDialog();
  useEffect(() => {
    let live = true;
    cfg.loadLookups(ctx.companyId).then((l) => { if (live) setLookups(l); }).catch((e: Error) => { if (live) { setLoadError(e.message); void dlg.error(e.message, { title: `Could not load the ${singular} screen` }); } });
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.companyId, dlg]);
  // A master record made with Ctrl+M on one of the form's pickers: reload the pick-lists so it is in them before the field is set.
  useOnMasterChanged(async () => {
    const l = await cfg.loadLookups(ctx.companyId);
    flushSync(() => setLookups(l));
  });

  // ---- the list ----
  const [rows, setRows] = useState<R[]>([]);
  const [total, setTotal] = useState(0);
  const [listReady, setListReady] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ text: string; kind: MsgKind }>({ text: "Loading…", kind: "info" });
  const loadList = useCallback(async () => {
    try {
      const r = await cfg.list({ companyId: ctx.companyId, branchId: ctx.branchId, fiscalYear: ctx.fyCode, status: statusFilter || undefined, search: search.trim() || undefined, limit: 1000 });
      setRows(r.rows); setTotal(r.total); setListReady(true); setMsg({ text: "Ready", kind: "info" });
    } catch (e) { setMsg({ text: (e as Error).message, kind: "err" }); void dlg.error((e as Error).message); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.companyId, ctx.branchId, ctx.fyCode, statusFilter, search, dlg]);
  useEffect(() => { const t = window.setTimeout(() => void loadList(), search ? 250 : 0); return () => window.clearTimeout(t); }, [loadList, search]);

  // ---- tabs ----
  const [tabs, setTabs] = useState<EntryTab<F>[]>([]);
  const [active, setActive] = useState<Active>("list");
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const activeRef = useRef(active);
  activeRef.current = active;
  const { activate, forget } = useWorkspaceFocus(active, setActive);
  const nextId = useRef(1);
  const initialViewHandled = useRef(false);
  const snaps = useRef(new Map<number, MutableRefObject<DocSnapshot<F> | null>>());
  const snapOf = (id: number) => {
    let s = snaps.current.get(id);
    if (!s) { s = { current: null }; snaps.current.set(id, s); }
    return s;
  };

  const addTab = useCallback((t: Pick<EntryTab<F>, "docId"> & Partial<Pick<EntryTab<F>, "title" | "initialForm">>) => {
    const id = nextId.current++;
    setTabs((cur) => [...cur, { id, docId: t.docId, title: t.title ?? `New ${singular}`, dirty: false, initialForm: t.initialForm }]);
    activate(id);
  }, [activate, singular]);
  const openNew = useCallback((prefill?: F) => addTab({ docId: null, initialForm: prefill }), [addTab]);
  const openDoc = useCallback((row: R) => {
    const open = tabsRef.current.find((t) => t.docId === row.id);
    if (open) activate(open.id);
    else addTab({ docId: row.id, title: cfg.numberOf(row) });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activate, addTab]);
  // Keep the list as the landing view so users choose which saved document to open.
  useEffect(() => { initialViewHandled.current = true; }, []);
  const openDocId = useCallback((id: number) => {
    const open = tabsRef.current.find((t) => t.docId === id);
    if (open) activate(open.id);
    else addTab({ docId: id, title: Singular }); // the tab renames itself with the document number once it is open
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activate, addTab]);
  useOpenRequest(ctx.openRequest, openDocId);
  const navigation = useRef(0);
  const navigateRecord = useCallback(async (id: number) => {
    const tabId = activeRef.current;
    if (typeof tabId !== "number") {
      const row = rows.find((r) => r.id === id);
      if (row) openDoc(row);
      return;
    }
    const tab = tabsRef.current.find((t) => t.id === tabId);
    const row = rows.find((r) => r.id === id);
    if (!tab || !row || tab.docId === id) return;
    if (tab.dirty && !(await dlg.confirm(`Discard unsaved changes and open ${singular} ${cfg.numberOf(row)}?`, { title: "Discard unsaved changes?", variant: "warning", confirmLabel: "Discard", cancelLabel: "Stay here" }))) return;
    const request = ++navigation.current;
    try { // the record on screen stays until the next one has arrived
      const record = await cfg.get(id, ctx.companyId);
      if (request !== navigation.current) return; // a later arrow press won
      parkRecord(id, record);
    } catch (e) { void dlg.error((e as Error).message); return; }
    const snapshot = snaps.current.get(tabId);
    if (snapshot) snapshot.current = null;
    setTabs((current) => current.map((t) => t.id === tabId ? { ...t, docId: id, rev: (t.rev ?? 0) + 1, title: cfg.numberOf(row), dirty: false, initialForm: undefined } : t));
  }, [cfg, dlg, openDoc, rows, singular]);
  useEffect(() => {
    if (!seed || !lookups || consumedSeed === seed.n) return;
    consumedSeed = seed.n;
    seed.build(lookups).then((prefill) => openNew(prefill)).catch((e: Error) => void dlg.error(e.message));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed, lookups]);
  const closeTab = useCallback(async (id: number, force = false) => {
    if (!force && tabsRef.current.find((t) => t.id === id)?.dirty
      && !(await dlg.confirm(`This ${singular} has unsaved changes. Close the tab and lose them?`, { title: "Close this tab?", variant: "warning", confirmLabel: "Close tab", cancelLabel: "Keep editing" }))) return;
    const list = tabsRef.current, at = list.findIndex((t) => t.id === id); // read again: the tabs may have changed while the question was open
    if (at < 0) return;
    snaps.current.delete(id);
    forget(id);
    if (activeRef.current === id) {
      const fallback = list[at - 1]?.id ?? list[at + 1]?.id;
      if (fallback) activate(fallback);
      else activate("list");
    }
    setTabs(list.filter((t) => t.id !== id));
  }, [activate, dlg, forget, singular]);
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

  useDraftAutosave({
    ready: !!lookups, tabs, snapOf: snapOf,
    reopen: (snapshot) => {
      const id = nextId.current++;
      snapOf(id).current = snapshot;
      setTabs((cur) => [...cur, { id, docId: null, title: "Restored draft", dirty: true }]);
      activate(id);
    },
  });

  // the app asks before switching screen / company / branch / year: tell it whether any tab has unsaved work
  const anyDirty = tabs.some((t) => t.dirty);
  useEffect(() => { ctx.dirtyRef.current = anyDirty; });
  useEffect(() => () => { ctx.dirtyRef.current = false; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!anyDirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [anyDirty]);

  // ---- shortcuts that belong to the tab strip ----
  const [help, setHelp] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = ["INPUT", "TEXTAREA", "SELECT"].includes((e.target as HTMLElement).tagName);
      const activeId = activeRef.current;
      const activeEntry = typeof activeId === "number" ? tabsRef.current.find((t) => t.id === activeId) : undefined;
      if (e.key === "Escape" && !e.defaultPrevented && !((e.target as HTMLElement).closest?.('[role="dialog"]')) && activeEntry && activeEntry.docId == null) {
        e.preventDefault();
        void closeTab(activeEntry.id);
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.code === "Comma" || e.code === "Period")) {
        e.preventDefault();
        const order: Active[] = tabsRef.current.map((t) => t.id);
        const at = order.indexOf(activeRef.current);
        if (order.length) activate(order[(at + (e.code === "Period" ? 1 : -1) + order.length) % order.length]);
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyW") {
        if (typeof activeRef.current === "number") { e.preventDefault(); void closeTab(activeRef.current); }
      } else if (activeRef.current === "list") {
        const ctrl = e.ctrlKey || e.metaKey;
        if ((ctrl && e.key.toLowerCase() === "n") || e.key === "F3") { e.preventDefault(); openNew(); }
        else if (e.key === "F4" || (ctrl && e.key.toLowerCase() === "f") || (e.key === "/" && !typing)) { e.preventDefault(); searchRef.current?.focus(); }
        else if (e.key === "F1" || (e.key === "?" && !typing)) { e.preventDefault(); setHelp(true); }
        else if (e.key === "Escape" && help) setHelp(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activate, closeTab, openNew, help]);

  // status bar while the list is open (a document tab sets its own)
  const listHints = [`F3: New ${singular}`, "Enter/click: Open", "/: Search", "Alt+, Alt+.: Tabs", "F1: Help"];
  useEffect(() => {
    if (active === "list") ctx.setStatus({ mode: "view", count: total, shown: rows.length, message: msg.text, kind: msg.kind, hints: listHints });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, total, rows.length, msg, ctx.setStatus]);
  const mountedAt = useMemo(() => Date.now(), [active]); // eslint-disable-line react-hooks/exhaustive-deps
  const note = ctx.externalMessage && ctx.externalMessage.n >= mountedAt ? ctx.externalMessage : null;
  const activeTab = typeof active === "number" ? tabs.find((t) => t.id === active) : undefined;
  return (
    <main className="ledger flex min-h-0 min-w-0 flex-1 flex-col">
      <WorkspaceTabs ariaLabel={cfg.tabsLabel} active={active}
        tabs={tabs} onSelect={activate} onClose={(id) => void closeTab(id)} onNew={() => openNew()} newTitle={`New ${singular} (F3)`}
        navigation={{ ids: rows.map((r) => r.id).reverse(), currentId: activeTab?.docId ?? null, viewOnly: active === "list", onNavigate: (id) => void navigateRecord(id) }} />

      {loadError ? <p className="p-5 text-rose-700">{loadError}</p>
        : !lookups ? <p className="p-5 text-slate-500">Loading…</p>
        : activeTab ? (
          <div key={`${activeTab.id}:${activeTab.rev ?? 0}`} id={`purchase-workspace-panel-${activeTab.id}`} role="tabpanel" aria-labelledby={`purchase-workspace-tab-${activeTab.id}`} tabIndex={0} className="flex min-h-0 min-w-0 flex-1">
            <RecordCount.Provider value={rows.length}>{renderEntry({
              tabId: activeTab.id, lookups, docId: activeTab.docId, initialForm: activeTab.initialForm, hookSnapRef: snapOf(activeTab.id), externalMessage: note,
              onMeta, onNew: openNew, onOpenDoc: openDocId, onClose: (id) => void closeTab(id, true), onListChanged: () => void loadList(),
            })}</RecordCount.Provider>
          </div>
        ) : (
          <section data-purchase-document className="flex min-h-0 flex-1 flex-col gap-4 px-6 py-5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <h1 className="lg-title">{plural}</h1>
              <ContextChips branchName={ctx.branchName} fyCode={ctx.fyCode} />
              <span className="flex-1" />
              <button type="button" className="btn btn-primary h-9 px-4" onClick={() => openNew()}><Plus size={15} /> New {singular} <span className="kbd">F3</span></button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="relative min-w-[220px] flex-1 sm:max-w-md">
                <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input ref={searchRef} type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={cfg.searchPlaceholder} aria-label={`Search ${plural.toLowerCase()}`} className="fld w-full pl-9" />
              </label>
              <label className="text-[12px] text-slate-600">Status <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label={`Filter ${plural.toLowerCase()} by status`} className="fld ml-2 min-w-[150px]">
                <option value="">All statuses</option>{cfg.statusOptions.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select></label>
              <span className="text-[12px] tabular-nums text-slate-500" aria-live="polite">{listReady ? `${rows.length} shown · ${total} total` : msg.text}</span>
            </div>
            <div className="lg-card lg-scroll min-h-0 flex-1 overflow-auto">
              {!listReady || !rows.length ? <EmptyList icon={cfg.icon}
                title={!listReady ? (msg.kind === "err" ? msg.text : `Loading saved ${plural.toLowerCase()}…`) : search || statusFilter ? `No ${plural.toLowerCase()} match these filters` : `No saved ${plural.toLowerCase()} yet`}
                hint={!listReady ? "The list will appear when records are ready." : search || statusFilter ? "Change or clear the filters to see more records." : `Choose New to enter the first ${singular}.`} />
                : <div className="min-w-full overflow-x-auto"><div className={`${cfg.minWidth} min-w-full`}>
                  <div role="row" className={`${cfg.grid} sticky top-0 z-10 grid gap-3 border-b border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500`}>
                    {cfg.columns.map((c, i) => <div key={i} className={c.align === "right" ? "text-right" : "text-left"}>{c.header}</div>)}
                  </div>
                  {rows.map((row) => <button key={row.id} type="button" data-workspace-row={row.id} onClick={() => openDoc(row)} aria-label={`Open ${singular} ${cfg.numberOf(row)}, ${cfg.stateOf(row)}`}
                    className={`${cfg.grid} ${cfg.minWidth} grid w-full gap-3 border-b border-slate-100 px-3 py-2.5 text-left text-[12.5px] transition-colors hover:bg-cobalt-50/70 focus-visible:bg-cobalt-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cobalt-600`}>
                    {cfg.columns.map((c, i) => <span key={i} className={`min-w-0 truncate ${c.align === "right" ? "text-right" : "text-left"}`}>{c.cell(row, (v) => String(v ?? "").slice(0, 10).replace(/-/g, "."))}</span>)}
                  </button>)}
                </div></div>}
            </div>
          </section>
        )}
      {help && active === "list" && <ShortcutsOverlay onClose={() => setHelp(false)} shortcuts={[["F3 / Ctrl+N", `New ${singular} in a new tab`], ["Enter / click", `Open the selected ${singular}`], ["F4 / Ctrl+F / /", "Search the list"], ["Alt+, / Alt+.", "Previous / next tab"], ["Alt+W", `Close the open ${singular} tab`], ["F1 / ?", "This help"]]} />}
    </main>
  );
}
