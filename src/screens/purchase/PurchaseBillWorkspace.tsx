import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { RecordCount, parkRecord } from "../../lib/recordView";
import { useOpenRequest } from "../../lib/openRequest";
import { Plus, Receipt, Search } from "lucide-react";
import { flushSync } from "react-dom";
import { purchaseApi, type PListRow, type PLookups } from "../../api";
import { useDialog } from "../../components/Dialog";
import { ContextChips, Pill, money } from "../../components/purchase/Bits";
import { EmptyList, WorkspaceTabs } from "../../components/purchase/WorkspaceTabs";
import { ShortcutsOverlay } from "../../components/ShortcutsOverlay";
import { useOnMasterChanged } from "../../lib/masterEvents";
import { useWorkspaceFocus } from "../../lib/workspaceFocus";
import { adToBs } from "../../lib/nepaliDate";
import type { MsgKind } from "../../types";
import PurchaseBillEntry, { OPTIONS, STATE_TONE, type BForm } from "./PurchaseBillScreen";
import type { PurchaseScreenProps } from "./PurchaseOrderScreen";
import type { DocSnapshot } from "./useDocScreen";

// The Purchase Bill screen: a tab strip with the bill list first and one tab per bill being entered or viewed.
// Only the open tab is on screen; the others keep their document in a snapshot and come back exactly as they were left.

interface EntryTab { rev?: number; id: number; docId: number | null; title: string; dirty: boolean; state: string | null; initialForm?: BForm; fromChallan: { id: number; n: number } | null }
type Active = "list" | number;
interface TabSnap { hook: MutableRefObject<DocSnapshot<BForm> | null> }

const LIST_HINTS = ["F3: New bill", "Enter: Open", "Del: Delete draft", "/: Search", "Alt+, Alt+.: Tabs", "F1: Help"];
const LIST_HELP: [string, string][] = [
  ["F3 / Ctrl+N", "New bill in a new tab"],
  ["Enter", "Open the highlighted bill in its own tab (a bill already open is just shown)"],
  ["↑ / ↓", "Move through the list"],
  ["Delete", "Delete the highlighted draft bill (asks first; posted bills cannot be deleted)"],
  ["/ or F4 or Ctrl+F", "Search the list"],
  ["Alt+, / Alt+.", "Previous / next tab"],
  ["Alt+W", "Close the open bill tab"],
  ["F1 / ?", "This help"],
];

// The "Create Bill" request from a challan is acted on once, however often this screen is mounted again afterwards.
let consumedChallan = 0;

export default function PurchaseBillWorkspace(p: PurchaseScreenProps & { fromChallan: { id: number; n: number } | null }) {
  const [lookups, setLookups] = useState<PLookups | null>(null);
  const [loadError, setLoadError] = useState("");
  const dlg = useDialog();
  useEffect(() => {
    let live = true;
    purchaseApi.lookups(p.companyId).then((l) => { if (live) setLookups(l); }).catch((e: Error) => { if (live) { setLoadError(e.message); void dlg.error(e.message, { title: "Could not load the bill screen" }); } });
    return () => { live = false; };
  }, [p.companyId, dlg]);
  // A master record made with Ctrl+M on one of the bill's pickers: reload the pick-lists so it is in them before the field is set.
  useOnMasterChanged(async () => {
    const l = await purchaseApi.lookups(p.companyId);
    flushSync(() => setLookups(l));
  });

  // ---- the list ----
  const [rows, setRows] = useState<PListRow[]>([]);
  const [total, setTotal] = useState(0);
  const [listReady, setListReady] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ text: string; kind: MsgKind }>({ text: "Loading…", kind: "info" });
  const searchRef = useRef<HTMLInputElement>(null);
  const loadList = useCallback(async () => {
    try {
      const r = await purchaseApi.list("bills", { companyId: p.companyId, branchId: p.branchId, fiscalYear: p.fyCode, status: statusFilter || undefined, search: search.trim() || undefined, limit: 1000 });
      setRows(r.rows); setTotal(r.total); setListReady(true); setMsg({ text: "Ready", kind: "info" });
    } catch (e) { setMsg({ text: (e as Error).message, kind: "err" }); void dlg.error((e as Error).message); }
  }, [p.companyId, p.branchId, p.fyCode, statusFilter, search, dlg]);
  useEffect(() => { const t = setTimeout(() => void loadList(), search ? 250 : 0); return () => clearTimeout(t); }, [loadList, search]);

  // Delete on a highlighted row: only a draft can go, it must not be open in a tab, and the person is asked first.
  const deleteDraft = async (row: PListRow) => {
    const no = String(row.invoiceNumber);
    if (String(row.state) !== "DRAFT") { void dlg.warning(`Bill ${no} is ${String(row.state).toLowerCase()}; only a draft bill can be deleted.`, { title: "Cannot delete" }); return; }
    if (tabsRef.current.some((t) => t.docId === row.id)) { void dlg.warning(`Bill ${no} is open in a tab. Close that tab first.`, { title: "Cannot delete" }); return; }
    if (!(await dlg.confirm(`Delete draft bill ${no}? This cannot be undone.`, { title: "Delete draft bill?", variant: "danger", confirmLabel: "Delete" }))) return;
    try { await purchaseApi.remove("bills", row.id, p.companyId, p.userId); setMsg({ text: `Deleted ${no}`, kind: "ok" }); await loadList(); }
    catch (e) { void dlg.error((e as Error).message); }
  };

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

  const addTab = useCallback((t: Pick<EntryTab, "docId" | "fromChallan"> & Partial<Pick<EntryTab, "title" | "initialForm">>) => {
    const id = nextId.current++;
    setTabs((cur) => [...cur, { id, docId: t.docId, title: t.title ?? "New bill", dirty: false, state: null, initialForm: t.initialForm, fromChallan: t.fromChallan }]);
    activate(id);
  }, [activate]);
  const openNew = useCallback((prefill?: BForm) => addTab({ docId: null, fromChallan: null, initialForm: prefill }), [addTab]);
  const openDoc = useCallback((row: PListRow) => {
    const open = tabsRef.current.find((t) => t.docId === row.id);
    if (open) activate(open.id);
    else addTab({ docId: row.id, fromChallan: null, title: String(row.invoiceNumber) });
  }, [activate, addTab]);
  // Keep the register as the landing view; users choose the bill they want to open.
  useEffect(() => { initialViewHandled.current = true; }, []);
  const closeTab = useCallback(async (id: number, force = false) => {
    if (!force && tabsRef.current.find((t) => t.id === id)?.dirty
      && !(await dlg.confirm("This bill has unsaved changes. Close the tab and lose them?", { title: "Close this tab?", variant: "warning", confirmLabel: "Close tab", cancelLabel: "Keep editing" }))) return;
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
  const onMeta = useCallback((id: number, meta: { title: string; dirty: boolean; docId: number | null; state: string | null }) => {
    setTabs((cur) => {
      let changed = false;
      const next = cur.map((t) => {
        if (t.id !== id || (t.title === meta.title && t.dirty === meta.dirty && t.docId === meta.docId && t.state === meta.state)) return t;
        changed = true;
        return { ...t, ...meta };
      });
      return changed ? next : cur;
    });
  }, []);

  // another screen (the ledger report) asked for one bill to be opened
  useOpenRequest(p.openRequest, (id) => {
    const open = tabsRef.current.find((t) => t.docId === id);
    if (open) activate(open.id);
    else addTab({ docId: id, fromChallan: null, title: "Bill" });
  });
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
    if (tab.dirty && !(await dlg.confirm(`Discard unsaved changes and open bill ${String(row.invoiceNumber)}?`, { title: "Discard unsaved changes?", variant: "warning", confirmLabel: "Discard", cancelLabel: "Stay here" }))) return;
    const request = ++navigation.current;
    try { // the record on screen stays until the next one has arrived
      const record = await purchaseApi.get("bills", id, p.companyId);
      if (request !== navigation.current) return; // a later arrow press won
      parkRecord(id, record);
    } catch (e) { void dlg.error((e as Error).message); return; }
    const snapshot = snaps.current.get(tabId);
    if (snapshot) snapshot.hook.current = null;
    setTabs((current) => current.map((t) => t.id === tabId ? { ...t, docId: id, rev: (t.rev ?? 0) + 1, title: String(row.invoiceNumber), dirty: false, state: String(row.state), initialForm: undefined, fromChallan: null } : t));
  }, [dlg, openDoc, rows]);
  // a challan's "Create Bill" opens a new tab
  useEffect(() => {
    if (!p.fromChallan || consumedChallan === p.fromChallan.n) return;
    consumedChallan = p.fromChallan.n;
    addTab({ docId: null, fromChallan: p.fromChallan });
  }, [p.fromChallan, addTab]);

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
        else if (!typing && (e.key === "ArrowDown" || e.key === "ArrowUp") && rows.length) {
          e.preventDefault();
          const at = rows.findIndex((r) => r.id === selectedId);
          const next = e.key === "ArrowDown" ? Math.min(rows.length - 1, at + 1) : Math.max(0, at < 0 ? 0 : at - 1);
          setSelectedId(rows[next].id);
          window.requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-bill-row="${rows[next].id}"]`)?.focus());
        }
        else if (!typing && e.key === "Enter" && selectedId !== null) { const row = rows.find((r) => r.id === selectedId); if (row) { e.preventDefault(); openDoc(row); } }
        else if (!typing && e.key === "Delete" && selectedId !== null) { const row = rows.find((r) => r.id === selectedId); if (row) { e.preventDefault(); void deleteDraft(row); } }
        else if (e.key === "F1" || (e.key === "?" && !typing)) { e.preventDefault(); setHelp(true); }
        else if (e.key === "Escape" && help) setHelp(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activate, closeTab, openNew, help, rows, selectedId]);

  // status bar while the list is open (a bill tab sets its own)
  useEffect(() => {
    if (active === "list") p.setStatus({ mode: "view", count: total, shown: rows.length, message: msg.text, kind: msg.kind, hints: LIST_HINTS });
  }, [active, total, rows.length, msg, p.setStatus]);

  const mountedAt = useMemo(() => Date.now(), [active]);
  const note = p.externalMessage && p.externalMessage.n >= mountedAt ? p.externalMessage : null;
  const calendar = p.calendar;
  const dateText = (v: unknown) => { const s = String(v ?? "").slice(0, 10); return (calendar === "BS" ? (adToBs(s) ?? s) : s).replace(/-/g, "."); };
  const activeTab = typeof active === "number" ? tabs.find((t) => t.id === active) : undefined;

  const COLS = "grid-cols-[116px_108px_minmax(180px,2fr)_minmax(120px,1fr)_84px_112px_132px]";
  const statusTabs = [{ value: "", label: "All" }, ...OPTIONS];

  return (
    <main className="ledger flex min-h-0 min-w-0 flex-1 flex-col">
      <WorkspaceTabs ariaLabel="Purchase bill tabs" active={active}
        tabs={tabs} onSelect={activate} onClose={(id) => closeTab(id)} onNew={() => openNew()} newTitle="New bill (F3)"
        navigation={{ ids: rows.map((r) => r.id).reverse(), currentId: activeTab?.docId ?? null, viewOnly: active === "list", onNavigate: (id) => void navigateRecord(id) }}
        rightContent={activeTab?.state ? <Pill text={activeTab.state} tone={STATE_TONE[activeTab.state]} /> : null} />

      {loadError ? <p className="p-5 text-rose-700">{loadError}</p>
        : !lookups ? <p className="p-5 text-slate-500">Loading…</p>
        : activeTab ? (
          <div id={`purchase-workspace-panel-${activeTab.id}`} role="tabpanel" aria-labelledby={`purchase-workspace-tab-${activeTab.id}`} tabIndex={0} className="flex min-h-0 min-w-0 flex-1">
            <RecordCount.Provider value={rows.length}><PurchaseBillEntry key={`${activeTab.id}:${activeTab.rev ?? 0}`} {...p} externalMessage={note} tabId={activeTab.id} lookups={lookups} docId={activeTab.docId} initialForm={activeTab.initialForm} fromChallan={activeTab.fromChallan}
              hookSnapRef={snapOf(activeTab.id).hook} onMeta={onMeta} onNew={openNew} onClose={(id) => closeTab(id, true)} onListChanged={() => void loadList()} /></RecordCount.Provider>
          </div>
        ) : (
          <section data-purchase-document className="flex min-h-0 flex-1 flex-col gap-4 px-6 py-5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <h1 className="lg-title">Purchase bills</h1>
              <ContextChips branchName={p.branchName} fyCode={p.fyCode} />
              <span className="flex-1" />
              <button type="button" className="btn btn-primary h-9 px-4" onClick={() => openNew()}><Plus size={15} /> New bill <span className="kbd">F3</span></button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="relative min-w-[220px] flex-1 sm:max-w-md">
                <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input ref={searchRef} type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search invoice, vendor, or supplier reference…" aria-label="Search purchase bills" className="fld w-full pl-9" />
              </label>
              <label className="text-[12px] text-slate-600">Status <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter purchase bills by status" className="fld ml-2 min-w-[160px]">
                <option value="">All statuses</option>{OPTIONS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select></label>
              <span className="text-[12px] tabular-nums text-slate-500" aria-live="polite">{listReady ? `${rows.length} shown · ${total} total` : msg.text}</span>
            </div>
            <div className="lg-card lg-scroll min-h-0 flex-1 overflow-auto">
              {!listReady || !rows.length ? <EmptyList icon={<Receipt size={20} />}
                title={!listReady ? (msg.kind === "err" ? msg.text : "Loading saved bills…") : search || statusFilter ? "No bills match these filters" : "No saved purchase bills yet"}
                hint={!listReady ? "The bill list will appear when records are ready." : search || statusFilter ? "Change or clear the filters to see more bills." : "Choose New to enter the first purchase bill."} />
                : <table className="xl-table min-w-[900px] w-full text-[12px]" aria-label="Purchase bills">
                  <thead><tr><th className="text-left">Invoice</th><th className="text-right">Date</th><th className="text-left">Vendor</th><th className="text-left">Supplier ref.</th><th className="text-right">Due date</th><th className="text-left">Status</th><th className="text-right">Amount</th><th aria-label="Actions" /></tr></thead>
                  <tbody>{rows.map((row) => <tr key={row.id} data-bill-row={row.id} data-selected={selectedId === row.id} tabIndex={0} aria-label={`Bill ${row.invoiceNumber}, ${row.vendorName}, ${row.state}`} onFocus={() => setSelectedId(row.id)} onClick={() => openDoc(row)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); openDoc(row); } }} className={`cursor-pointer focus:outline-none focus-visible:bg-cobalt-50 ${selectedId === row.id ? "bg-cobalt-50" : "hover:bg-slate-50"}`}>
                    <td className="font-mono font-semibold text-cobalt-800">{row.invoiceNumber}</td><td className="text-right tabular-nums">{dateText(row.invoiceDate)}</td><td>{row.vendorName}</td><td className="font-mono">{row.vendorInvoiceNo || "—"}</td><td className="text-right tabular-nums">{dateText(row.dueDate)}</td><td><Pill text={String(row.state)} tone={STATE_TONE[String(row.state)] ?? "slate"} /></td><td className="text-right font-medium tabular-nums">{money(row.totalAmount)}</td>
                    <td className="text-right">{String(row.state) === "DRAFT" && <button type="button" className="btn h-7 px-2" aria-label={`Delete draft bill ${row.invoiceNumber}`} onClick={(e) => { e.stopPropagation(); void deleteDraft(row); }}>Delete</button>}</td>
                  </tr>)}</tbody>
                </table>}
            </div>
          </section>
        )}
      {help && active === "list" && <ShortcutsOverlay onClose={() => setHelp(false)} shortcuts={LIST_HELP} />}
    </main>
  );
}
