import { useDraftAutosave } from "../../shell/useDraftAutosave";
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { RecordCount, parkRecord } from "../../lib/recordView";
import { useOpenRequest } from "../../lib/openRequest";
import { BookOpen, Plus } from "lucide-react";
import { flushSync } from "react-dom";
import { journalApi, type JListRow, type JLookups } from "../../api";
import { useDialog } from "../../components/Dialog";
import { ContextChips } from "../../components/purchase/Bits";
import { EmptyList, WorkspaceTabs } from "../../components/purchase/WorkspaceTabs";
import { ShortcutsOverlay } from "../../components/ShortcutsOverlay";
import { useOnMasterChanged } from "../../lib/masterEvents";
import { useWorkspaceFocus } from "../../lib/workspaceFocus";
import type { MsgKind } from "../../types";
import JournalVoucherEntry from "./JournalVoucherEntry";
import type { PurchaseScreenProps } from "../purchase/PurchaseOrderScreen";
import type { DocSnapshot } from "../purchase/useDocScreen";
import type { JForm } from "../../lib/journalForm";

// The Journal Voucher screen (same workspace as the Purchase Bill screen): a tab strip with the bill list first and one tab per bill being entered or viewed.
// Only the open tab is on screen; the others keep their document in a snapshot and come back exactly as they were left.

interface EntryTab { rev?: number; id: number; docId: number | null; title: string; dirty: boolean; initialForm?: JForm }
type Active = "list" | number;
interface TabSnap { hook: MutableRefObject<DocSnapshot<JForm> | null> }

const LIST_HINTS = ["F3: New voucher", "Record arrows: Browse", "Alt+, Alt+.: Tabs", "F1: Help"];
const LIST_HELP: [string, string][] = [
  ["F3 / Ctrl+N", "New voucher in a new tab"],
  ["Record arrows", "Open the first, previous, next or last saved voucher in view mode"],
  ["Alt+, / Alt+.", "Previous / next tab"],
  ["Alt+W", "Close the open voucher tab"],
  ["F1 / ?", "This help"],
];

export default function JournalVoucherWorkspace(p: PurchaseScreenProps & { companyName: string }) {
  const [lookups, setLookups] = useState<JLookups | null>(null);
  const [loadError, setLoadError] = useState("");
  const dlg = useDialog();
  useEffect(() => {
    let live = true;
    journalApi.lookups(p.companyId).then((l) => { if (live) setLookups(l); }).catch((e: Error) => { if (live) { setLoadError(e.message); void dlg.error(e.message, { title: "Could not load the journal voucher screen" }); } });
    return () => { live = false; };
  }, [p.companyId, dlg]);
  // A master record made with Ctrl+M on one of the bill's pickers: reload the pick-lists so it is in them before the field is set.
  useOnMasterChanged(async () => {
    const l = await journalApi.lookups(p.companyId);
    flushSync(() => setLookups(l));
  });

  // ---- the list ----
  const [rows, setRows] = useState<JListRow[]>([]);
  const [total, setTotal] = useState(0);
  const [listReady, setListReady] = useState(false);
  const [msg, setMsg] = useState<{ text: string; kind: MsgKind }>({ text: "Loading…", kind: "info" });
  const loadList = useCallback(async () => {
    try {
      const r = await journalApi.list({ companyId: p.companyId, branchId: p.branchId, fiscalYear: p.fyCode, limit: 1000 });
      setRows(r.rows); setTotal(r.total); setListReady(true); setMsg({ text: "Ready", kind: "info" });
    } catch (e) { setMsg({ text: (e as Error).message, kind: "err" }); void dlg.error((e as Error).message); }
  }, [p.companyId, p.branchId, p.fyCode, dlg]);
  useEffect(() => { void loadList(); }, [loadList]);

  // ---- tabs ----
  const [tabs, setTabs] = useState<EntryTab[]>([]);
  const [active, setActive] = useState<Active>("list");
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const activeRef = useRef(active);
  activeRef.current = active;
  const { activate, forget } = useWorkspaceFocus(active, setActive);
  const nextId = useRef(1);
  const initialViewHandled = useRef(false);
  const snaps = useRef(new Map<number, TabSnap>());
  const snapOf = (id: number): TabSnap => {
    let s = snaps.current.get(id);
    if (!s) { s = { hook: { current: null } }; snaps.current.set(id, s); }
    return s;
  };

  const addTab = useCallback((t: Pick<EntryTab, "docId"> & Partial<Pick<EntryTab, "title" | "initialForm">>) => {
    const id = nextId.current++;
    setTabs((cur) => [...cur, { id, docId: t.docId, title: t.title ?? "New voucher", dirty: false, initialForm: t.initialForm }]);
    activate(id);
  }, [activate]);
  const openNew = useCallback((prefill?: JForm) => addTab({ docId: null, initialForm: prefill }), [addTab]);
  const openDocId = useCallback((id: number, title = "Voucher") => {
    const open = tabsRef.current.find((t) => t.docId === id);
    if (open) activate(open.id);
    else addTab({ docId: id, title });
  }, [activate, addTab]);
  useEffect(() => {
    if (!listReady || initialViewHandled.current) return;
    initialViewHandled.current = true;
    if (tabsRef.current.length || activeRef.current !== "list") return;
    const firstRecord = rows[0]; // the lists are newest-first: open the latest record
    if (firstRecord) openDocId(firstRecord.id, firstRecord.voucherNumber);
  }, [listReady, openDocId, rows]);
  useOpenRequest(p.openRequest, (id) => openDocId(id));
  const navigation = useRef(0);
  const navigateRecord = useCallback(async (id: number) => {
    const tabId = activeRef.current;
    if (typeof tabId !== "number") { openDocId(id); return; }
    const tab = tabsRef.current.find((t) => t.id === tabId);
    const row = rows.find((r) => r.id === id);
    if (!tab || !row || tab.docId === id) return;
    if (tab.dirty && !(await dlg.confirm(`Discard unsaved changes and open voucher ${row.voucherNumber}?`, { title: "Discard unsaved changes?", variant: "warning", confirmLabel: "Discard", cancelLabel: "Stay here" }))) return;
    const request = ++navigation.current;
    try { // the record on screen stays until the next one has arrived
      const record = await journalApi.get(id, p.companyId);
      if (request !== navigation.current) return; // a later arrow press won
      parkRecord(id, record);
    } catch (e) { void dlg.error((e as Error).message); return; }
    const snapshot = snaps.current.get(tabId);
    if (snapshot) snapshot.hook.current = null;
    setTabs((current) => current.map((t) => t.id === tabId ? { ...t, docId: id, rev: (t.rev ?? 0) + 1, title: row.voucherNumber, dirty: false, initialForm: undefined } : t));
  }, [dlg, openDocId, rows]);
  const closeTab = useCallback(async (id: number, force = false) => {
    if (!force && tabsRef.current.find((t) => t.id === id)?.dirty
      && !(await dlg.confirm("This voucher has unsaved changes. Close the tab and lose them?", { title: "Close this tab?", variant: "warning", confirmLabel: "Close tab", cancelLabel: "Keep editing" }))) return;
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

  useDraftAutosave({
    ready: !!lookups, tabs, snapOf: (id) => snapOf(id).hook,
    reopen: (snapshot) => {
      const id = nextId.current++;
      snapOf(id).hook.current = snapshot;
      setTabs((cur) => [...cur, { id, docId: null, title: "Restored draft", dirty: true }]);
      activate(id);
    },
  });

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
        if (typeof activeRef.current === "number") { e.preventDefault(); closeTab(activeRef.current); }
      } else if (activeRef.current === "list") {
        const ctrl = e.ctrlKey || e.metaKey;
        if ((ctrl && e.key.toLowerCase() === "n") || e.key === "F3") { e.preventDefault(); openNew(); }
        else if (e.key === "F1" || (e.key === "?" && !typing)) { e.preventDefault(); setHelp(true); }
        else if (e.key === "Escape" && help) setHelp(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activate, closeTab, openNew, help]);

  // status bar while the list is open (a bill tab sets its own)
  useEffect(() => {
    if (active === "list") p.setStatus({ mode: "view", count: total, shown: rows.length, message: msg.text, kind: msg.kind, hints: LIST_HINTS });
  }, [active, total, rows.length, msg, p.setStatus]);

  const mountedAt = useMemo(() => Date.now(), [active]);
  const note = p.externalMessage && p.externalMessage.n >= mountedAt ? p.externalMessage : null;
  const activeTab = typeof active === "number" ? tabs.find((t) => t.id === active) : undefined;

  return (
    <main className="ledger flex min-h-0 min-w-0 flex-1 flex-col">
      <WorkspaceTabs ariaLabel="Journal voucher tabs" active={active}
        tabs={tabs} onSelect={activate} onClose={(id) => closeTab(id)} onNew={() => openNew()} newTitle="New voucher (F3)"
        navigation={{ ids: rows.map((r) => r.id).reverse(), currentId: activeTab?.docId ?? null, viewOnly: active === "list", onNavigate: (id) => void navigateRecord(id) }} />

      {loadError ? <p className="p-5 text-rose-700">{loadError}</p>
        : !lookups ? <p className="p-5 text-slate-500">Loading…</p>
        : activeTab ? (
          <RecordCount.Provider value={rows.length}><JournalVoucherEntry key={`${activeTab.id}:${activeTab.rev ?? 0}`} {...p} externalMessage={note} tabId={activeTab.id} lookups={lookups} docId={activeTab.docId} initialForm={activeTab.initialForm}
            hookSnapRef={snapOf(activeTab.id).hook} onMeta={onMeta} onNew={openNew} onOpenDoc={(id) => openDocId(id)} onClose={(id) => closeTab(id, true)} onListChanged={() => void loadList()} /></RecordCount.Provider>
        ) : (
          <section data-purchase-document className="flex min-h-0 flex-1 flex-col gap-4 px-6 py-5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <h1 className="lg-title">Journal vouchers</h1>
              <ContextChips branchName={p.branchName} fyCode={p.fyCode} />
              <span className="flex-1" />
              <button type="button" className="btn btn-primary h-9 px-4" onClick={() => openNew()}><Plus size={15} /> New voucher <span className="kbd">F3</span></button>
            </div>
            <div className="lg-card lg-scroll min-h-0 flex-1 overflow-auto">
              <EmptyList icon={<BookOpen size={20} />}
                title={!listReady ? (msg.kind === "err" ? msg.text : "Loading saved vouchers…") : rows.length ? "No voucher open" : "No saved journal vouchers yet"}
                hint={!listReady ? "The workspace will open in view mode when records are ready." : rows.length ? "Use the record arrows above to browse, or choose New to create a voucher." : "Choose New to enter the first journal voucher."} />
            </div>
          </section>
        )}
      {help && active === "list" && <ShortcutsOverlay onClose={() => setHelp(false)} shortcuts={LIST_HELP} />}
    </main>
  );
}
