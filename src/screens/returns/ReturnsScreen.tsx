import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { Plus, Search, Undo2 } from "lucide-react";
import { returnsApi, type PLookups, type ReturnNoteDoc, type ReturnRow } from "../../api";
import { DateInput } from "../../components/DateInput";
import { useDialog } from "../../components/Dialog";
import { ContextChips, Pill, money } from "../../components/purchase/Bits";
import { EmptyList, WorkspaceTabs } from "../../components/purchase/WorkspaceTabs";
import { ShortcutsOverlay } from "../../components/ShortcutsOverlay";
import { useOpenRequest } from "../../lib/openRequest";
import { useWorkspaceFocus } from "../../lib/workspaceFocus";
import { defaultDate } from "../../lib/purchaseForm";
import { adToBs } from "../../lib/nepaliDate";
import type { MsgKind } from "../../types";
import { CountStrip, EntryFrame, HField, HeaderSummary, WideHeader, useEntryShell } from "../../components/purchase/EntryShell";
import { ProductInfoPanel, useProductInfo } from "../../components/purchase/ProductInfo";
import { VendorLedgerPeek } from "../../components/purchase/VendorLedgerPeek";
import NewReturnForm, { type ReturnFormSnapshot } from "./NewReturnForm";
import { returnLookups, returnWords, shownDate, type ReturnsProps } from "./returnCommon";

interface ReturnWorkspaceProps extends Omit<ReturnsProps, "kind"> {}
type Active = "list" | number;
type EntryTab =
  | { id: number; kind: "new"; title: string; dirty: boolean; invoiceId?: number }
  | { id: number; kind: "note"; title: string; dirty: boolean; docId: number; doc: ReturnNoteDoc };
interface NoteSnapshot { reversing: boolean; date: string; reason: string; initialDate: string }
interface TabSnapshot { form: MutableRefObject<ReturnFormSnapshot | null>; note: MutableRefObject<NoteSnapshot | null> }

const LIST_HINTS = ["F3: New return", "Enter: Open", "/: Search", "Alt+, Alt+.: Tabs", "F1: Help"];
const LIST_HELP: [string, string][] = [
  ["F3 / Ctrl+N", "New return in a new tab"],
  ["Enter", "Open the highlighted return (bill-linked purchase returns open in Purchase Bills)"],
  ["↑ / ↓", "Move through the list"],
  ["/ or F4 or Ctrl+F", "Search the list"],
  ["Alt+, / Alt+.", "Previous / next tab"],
  ["Alt+W", "Close the open tab; unsaved return or reversal changes ask before closing"],
  ["F1 / ?", "This help"],
];
let consumedInvoiceReturn = 0;

export function PurchaseReturnWorkspace(p: ReturnWorkspaceProps) {
  return <ReturnWorkspace {...p} kind="PURCHASE" />;
}

export function SalesReturnWorkspace(p: ReturnWorkspaceProps) {
  return <ReturnWorkspace {...p} kind="SALES" />;
}

// Kept as the shared entry point for any existing caller; App routes directly to the two named workspaces above.
export default function ReturnsScreen(p: ReturnsProps) {
  return <ReturnWorkspace {...p} />;
}

function ReturnWorkspace(p: ReturnsProps) {
  const w = returnWords(p.kind), dlg = useDialog();
  const [lookups, setLookups] = useState<PLookups | null>(null);
  const [loadError, setLoadError] = useState("");
  useEffect(() => {
    let live = true;
    returnLookups(p.kind, p.companyId, p.branchId, p.userId)
      .then((value) => { if (live) setLookups(value); })
      .catch((e: Error) => { if (live) { setLoadError(e.message); void dlg.error(e.message, { title: `Could not load ${w.title.toLowerCase()} lookups` }); } });
    return () => { live = false; };
  }, [p.kind, p.companyId, p.branchId, p.userId, dlg, w.title]);

  const [rows, setRows] = useState<ReturnRow[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"" | "POSTED" | "REVERSED">("");
  const [msg, setMsg] = useState<{ text: string; kind: MsgKind }>({ text: "Loading…", kind: "info" });
  const searchRef = useRef<HTMLInputElement>(null);
  const loadList = useCallback(async () => {
    try {
      const data = await returnsApi.list({ companyId: p.companyId, branchId: p.branchId, fiscalYear: p.fyCode, kind: p.kind, search: search.trim() || undefined });
      setRows(data);
      setMsg({ text: "Ready", kind: "info" });
    } catch (e) {
      setMsg({ text: (e as Error).message, kind: "err" });
      void dlg.error((e as Error).message);
    }
  }, [p.companyId, p.branchId, p.fyCode, p.kind, search, dlg]);
  useEffect(() => { const timer = window.setTimeout(() => void loadList(), search ? 250 : 0); return () => window.clearTimeout(timer); }, [loadList, search]);

  const [tabs, setTabs] = useState<EntryTab[]>([{ id: 1, kind: "new", title: "New return", dirty: false }]);
  const [active, setActive] = useState<Active>(1);
  const tabsRef = useRef(tabs); tabsRef.current = tabs;
  const activeRef = useRef(active); activeRef.current = active;
  const { activate, forget } = useWorkspaceFocus(active, setActive);
  const nextId = useRef(2);
  const snapshots = useRef(new Map<number, TabSnapshot>());
  const snapOf = (id: number): TabSnapshot => {
    let snapshot = snapshots.current.get(id);
    if (!snapshot) { snapshot = { form: { current: null }, note: { current: null } }; snapshots.current.set(id, snapshot); }
    return snapshot;
  };

  const openNew = useCallback((invoiceId?: number) => {
    const id = nextId.current++;
    setTabs((current) => [...current, { id, kind: "new", title: "New return", dirty: false, invoiceId }]);
    activate(id);
  }, [activate]);

  const openNoteDoc = useCallback((doc: ReturnNoteDoc) => {
    const existing = tabsRef.current.find((tab) => tab.kind === "note" && tab.docId === doc.id);
    if (existing) { activate(existing.id); return; }
    const id = nextId.current++;
    snapOf(id);
    setTabs((current) => [...current, { id, kind: "note", title: doc.noteNumber, dirty: false, docId: doc.id, doc }]);
    activate(id);
  }, [activate]);

  const openNote = useCallback(async (id: number) => {
    const existing = tabsRef.current.find((tab) => tab.kind === "note" && tab.docId === id);
    if (existing) { activate(existing.id); return; }
    try { openNoteDoc(await returnsApi.get(id, p.companyId)); }
    catch (e) { void dlg.error((e as Error).message); }
  }, [activate, dlg, openNoteDoc, p.companyId]);
  useOpenRequest(p.openRequest, (id) => void openNote(id));
  const navigateRecord = useCallback(async (id: number) => {
    const tabId = activeRef.current;
    if (typeof tabId !== "number") return;
    const tab = tabsRef.current.find((t) => t.id === tabId);
    const row = rows.find((r) => r.id === id);
    if (!tab || !row) return;
    if (tab.dirty && !(await dlg.confirm("Discard unsaved changes and open this return?", { title: "Discard unsaved changes?", variant: "warning", confirmLabel: "Discard", cancelLabel: "Stay here" }))) return;
    if (row.source === "BILL") { p.onOpenBill(row.id); return; }
    try {
      const doc = await returnsApi.get(row.id, p.companyId);
      snapshots.current.delete(tabId);
      const snapshot = snapOf(tabId);
      snapshot.form.current = null;
      snapshot.note.current = null;
      setTabs((current) => current.map((t) => t.id === tabId ? { id: tabId, kind: "note", title: doc.noteNumber, dirty: false, docId: doc.id, doc } : t));
    } catch (e) { void dlg.error((e as Error).message); }
  }, [dlg, p.companyId, p.onOpenBill, rows]);

  // A posted goods invoice can seed a new sales-return tab, just as a challan seeds an invoice tab.
  useEffect(() => {
    if (p.kind !== "SALES" || !p.fromInvoice || consumedInvoiceReturn === p.fromInvoice.n) return;
    consumedInvoiceReturn = p.fromInvoice.n;
    openNew(p.fromInvoice.id);
  }, [p.kind, p.fromInvoice, openNew]);

  const closeTab = useCallback(async (id: number, force = false) => {
    const currentTab = tabsRef.current.find((tab) => tab.id === id);
    if (!force && currentTab?.dirty
      && !(await dlg.confirm(currentTab.kind === "note"
        ? "This reversal has unsaved changes. Close the tab and lose them?"
        : "This return has unsaved changes. Close the tab and lose them?", {
        title: "Close this tab?", variant: "warning", confirmLabel: "Close tab", cancelLabel: "Keep editing",
      }))) return;
    const current = tabsRef.current, at = current.findIndex((tab) => tab.id === id);
    if (at < 0) return;
    const rest = current.filter((tab) => tab.id !== id);
    if (activeRef.current === id) {
      const fallback = current[at - 1]?.id ?? current[at + 1]?.id;
      if (fallback) activate(fallback);
      else { const newId = nextId.current++; setTabs([...rest, { id: newId, kind: "new", title: "New return", dirty: false }]); activate(newId); return; }
    }
    setTabs(rest);
    snapshots.current.delete(id);
    forget(id);
  }, [activate, dlg, forget]);

  const onMeta = useCallback((id: number, meta: { title: string; dirty: boolean }) => {
    p.dirtyRef.current = tabsRef.current.some((tab) => tab.id === id ? meta.dirty : tab.dirty);
    setTabs((current) => {
      let changed = false;
      const next = current.map((tab) => {
        if (tab.id !== id || tab.kind !== "new" || (tab.title === meta.title && tab.dirty === meta.dirty)) return tab;
        changed = true;
        return { ...tab, ...meta };
      });
      return changed ? next : current;
    });
  }, [p.dirtyRef]);

  const onNoteMeta = useCallback((id: number, dirty: boolean) => {
    p.dirtyRef.current = tabsRef.current.some((tab) => tab.id === id ? dirty : tab.dirty);
    setTabs((current) => current.map((tab) => tab.id === id && tab.kind === "note" && tab.dirty !== dirty ? { ...tab, dirty } : tab));
  }, [p.dirtyRef]);

  const onPosted = useCallback(async (tabId: number, message: string, noteId?: number) => {
    setMsg({ text: message, kind: "ok" });
    void loadList();
    void dlg.info(message, { title: "Return posted" });
    if (!noteId) { await closeTab(tabId, true); return; }

    const existing = tabsRef.current.find((tab) => tab.kind === "note" && tab.docId === noteId);
    if (existing && existing.id !== tabId) {
      await closeTab(tabId, true);
      activate(existing.id);
      return;
    }
    try {
      const doc = await returnsApi.get(noteId, p.companyId);
      const newTab = tabsRef.current.find((tab) => tab.id === tabId);
      if (!newTab) { openNoteDoc(doc); return; }
      snapshots.current.delete(tabId);
      forget(tabId);
      const snapshot = snapOf(tabId);
      snapshot.form.current = null;
      snapshot.note.current = null;
      setTabs((current) => current.map((tab) => tab.id === tabId
        ? { id: tabId, kind: "note", title: doc.noteNumber, dirty: false, docId: doc.id, doc }
        : tab));
    } catch (e) {
      await closeTab(tabId, true);
      void dlg.error(`Return posted, but its detail could not be opened: ${(e as Error).message}`);
    }
  }, [activate, closeTab, dlg, forget, loadList, openNoteDoc, p.companyId]);

  const anyDirty = tabs.some((tab) => tab.dirty);
  useEffect(() => { p.dirtyRef.current = anyDirty; });
  useEffect(() => () => { p.dirtyRef.current = false; }, [p.dirtyRef]);
  useEffect(() => {
    if (!anyDirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [anyDirty]);

  const [help, setHelp] = useState(false);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
      if (help) { if (event.key === "Escape" || event.key === "F1") { event.preventDefault(); setHelp(false); } return; }
      if (event.altKey && !event.ctrlKey && !event.metaKey && (event.code === "Comma" || event.code === "Period")) {
        event.preventDefault();
        const order: Active[] = tabsRef.current.map((tab) => tab.id);
        const at = order.indexOf(activeRef.current);
        if (order.length) activate(order[(at + (event.code === "Period" ? 1 : -1) + order.length) % order.length]);
      } else if (event.altKey && !event.ctrlKey && !event.metaKey && event.code === "KeyW") {
        if (typeof activeRef.current === "number") { event.preventDefault(); void closeTab(activeRef.current); }
      } else if (activeRef.current === "list") {
        const command = event.ctrlKey || event.metaKey;
        if ((command && event.key.toLowerCase() === "n") || event.key === "F3") { event.preventDefault(); openNew(); }
        else if (event.key === "F4" || (command && event.key.toLowerCase() === "f") || (event.key === "/" && !typing)) { event.preventDefault(); searchRef.current?.focus(); }
        else if (event.key === "F1" || (event.key === "?" && !typing)) { event.preventDefault(); setHelp(true); }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activate, closeTab, help, openNew]);

  const filteredRows = useMemo(() => rows.filter((row) => !statusFilter || row.state === statusFilter), [rows, statusFilter]);
  const activeTab = typeof active === "number" ? tabs.find((tab) => tab.id === active) : undefined;
  const dateText = (value: unknown) => {
    const date = String(value ?? "").slice(0, 10);
    return p.calendar === "BS" ? (adToBs(date) ?? date) : date;
  };
  useEffect(() => {
    if (active === "list") p.setStatus({ mode: "view", count: rows.length, shown: filteredRows.length, message: msg.text, kind: msg.kind, hints: LIST_HINTS });
  }, [active, rows.length, filteredRows.length, msg, p.setStatus]);

  return (
    <main className="ledger flex min-h-0 min-w-0 flex-1 flex-col">
      <WorkspaceTabs ariaLabel={`${w.title} tabs`} active={active}
        tabs={tabs} onSelect={activate} onClose={(id) => void closeTab(id)} onNew={() => openNew()} newTitle={`New ${w.title.toLowerCase()} (F3)`}
        navigation={{ ids: filteredRows.map((r) => r.id).reverse(), currentId: activeTab?.kind === "note" ? activeTab.docId : null, onNavigate: (id) => void navigateRecord(id) }} />
      {loadError ? <p className="p-5 text-rose-700">{loadError}</p>
        : !lookups ? <p className="p-5 text-slate-500">Loading…</p>
        : activeTab?.kind === "new" ? (
          <NewReturnForm key={activeTab.id} {...p} tabId={activeTab.id} invoiceId={activeTab.invoiceId} lookups={lookups}
            snapRef={snapOf(activeTab.id).form} onMeta={onMeta} onPosted={(message, noteId) => void onPosted(activeTab.id, message, noteId)} />
        ) : activeTab?.kind === "note" ? (
          <Note key={`${activeTab.id}:${activeTab.doc.id}:${activeTab.doc.state}`} {...p} lookups={lookups} tabId={activeTab.id} doc={activeTab.doc}
            snapRef={snapOf(activeTab.id).note} onMeta={onNoteMeta}
            onReversed={(doc) => {
              snapOf(activeTab.id).note.current = null;
              p.dirtyRef.current = tabsRef.current.some((tab) => tab.id !== activeTab.id && tab.dirty);
              setTabs((current) => current.map((tab) => tab.id === activeTab.id ? { ...tab, title: doc.noteNumber, dirty: false, doc } : tab));
              void loadList();
            }} />
        ) : (
          <section data-purchase-document className="flex min-h-0 flex-1 flex-col gap-4 px-6 py-5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <h1 className="lg-title">{w.title}</h1>
              <ContextChips branchName={p.branchName} fyCode={p.fyCode} />
              <span className="flex-1" />
              <button type="button" className="btn btn-primary h-9 px-4" onClick={() => openNew()}><Plus size={15} /> New return <span className="kbd">F3</span></button>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative w-full max-w-[380px]">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input ref={searchRef} data-field="returns.search" value={search} onChange={(event) => setSearch(event.target.value)}
                  placeholder={`Search by number, ${w.party.toLowerCase()} or ${w.bill}…  (/)`} aria-label={`Search ${w.title.toLowerCase()}`}
                  className="fld h-9 min-w-0 pl-9" onFocus={(event) => event.currentTarget.select()}
                  onKeyDown={(event) => { if (event.key === "ArrowDown" || event.key === "Enter") { event.preventDefault(); document.querySelector<HTMLElement>("[data-zone=list] [data-row]")?.focus(); } else if (event.key === "Escape") { event.stopPropagation(); event.currentTarget.blur(); } }} />
              </div>
              <div role="group" aria-label="Return status" className="inline-flex flex-wrap gap-0.5 rounded-lg bg-slate-200/70 p-0.5">
                {([{ value: "", label: "All" }, { value: "POSTED", label: "Posted" }, { value: "REVERSED", label: "Reversed" }] as const).map((option) => {
                  const selected = statusFilter === option.value;
                  return <button key={option.value || "all"} type="button" aria-pressed={selected} onClick={() => setStatusFilter(option.value)}
                    className={`h-8 rounded-md px-3 text-[12.5px] transition-colors ${selected ? "bg-white font-semibold text-ink shadow-sm" : "text-slate-600 hover:text-ink"}`}>{option.label}</button>;
                })}
              </div>
              <span className="text-[12.5px] text-slate-500">{filteredRows.length === rows.length ? `${rows.length} return${rows.length === 1 ? "" : "s"}` : `Showing ${filteredRows.length} of ${rows.length}`}</span>
            </div>
            <div data-zone="list" className="lg-card lg-scroll min-h-0 flex-1 overflow-auto"
              onKeyDown={(event) => {
                const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-row]"));
                const index = items.indexOf(event.target as HTMLElement);
                if (event.key === "ArrowDown") { event.preventDefault(); items[Math.min(index + 1, items.length - 1)]?.focus(); }
                else if (event.key === "ArrowUp") { event.preventDefault(); if (index <= 0) searchRef.current?.focus(); else items[index - 1]?.focus(); }
              }}>
              {filteredRows.length === 0
                ? <EmptyList icon={<Undo2 size={20} />} title={search || statusFilter ? "No returns match" : `No ${w.title.toLowerCase()} in this branch and year yet`}
                    hint={search || statusFilter ? "Try a different search or status." : "Press F3 to enter the first return."} />
                : <div className="overflow-x-auto">
                  <table className="xl-table w-full text-[13px]">
                    <thead><tr><th className="text-left">Return no</th><th className="text-left">Date ({p.calendar})</th><th className="text-left">{w.party}</th><th className="text-left">Against {w.bill}</th><th className="text-left">Status</th><th className="text-right">Amount</th></tr></thead>
                    <tbody>
                      {filteredRows.map((row) => (
                        <tr key={`${row.source}:${row.id}`} className="cursor-pointer hover:bg-slate-50"
                          onClick={() => (row.source === "BILL" ? p.onOpenBill(row.id) : void openNote(row.id))}>
                          <td><button type="button" data-row className="font-mono font-semibold text-cobalt-800 underline-offset-2 hover:underline">{row.noteNumber}</button></td>
                          <td className="tabular-nums">{dateText(row.noteDate)}</td>
                          <td>{row.partyName}</td>
                          <td>{row.against ?? <span className="text-slate-400">no {w.bill}</span>}</td>
                          <td><Pill text={row.state} tone={row.state === "POSTED" ? "green" : "red"} /></td>
                          <td className="text-right tabular-nums">{money(row.totalAmount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>}
            </div>
          </section>
        )}
      {help && <ShortcutsOverlay onClose={() => setHelp(false)} shortcuts={LIST_HELP} />}
    </main>
  );
}

function Note(p: ReturnsProps & {
  lookups: PLookups; tabId: number; doc: ReturnNoteDoc; snapRef: MutableRefObject<NoteSnapshot | null>;
  onMeta: (tabId: number, dirty: boolean) => void; onReversed: (doc: ReturnNoteDoc) => void;
}) {
  const { doc } = p, w = returnWords(p.kind), dlg = useDialog();
  const today = defaultDate(undefined);
  const restored = useRef(p.snapRef.current);
  const initialDate = restored.current?.initialDate ?? (today < doc.noteDate ? doc.noteDate : today);
  const [reversing, setReversing] = useState(restored.current?.reversing ?? false);
  const [date, setDate] = useState(restored.current?.date ?? initialDate);
  const [reason, setReason] = useState(restored.current?.reason ?? "");
  const [busy, setBusy] = useState(false);
  const dirty = reversing && (reason.trim().length > 0 || date !== initialDate);

  useEffect(() => {
    p.snapRef.current = { reversing, date, reason, initialDate };
    p.onMeta(p.tabId, dirty);
  }, [date, dirty, initialDate, p.onMeta, p.snapRef, p.tabId, reason, reversing]);

  const reverse = async () => {
    if (reason.trim().length < 3) return void dlg.warning("Give a reason (at least 3 characters).");
    setBusy(true);
    try { p.onReversed((await returnsApi.reverse(doc.id, p.companyId, { userId: p.userId, date, reason: reason.trim() })).document); }
    catch (e) { void dlg.error((e as Error).message); }
    finally { setBusy(false); }
  };

  const noInfo = useProductInfo(p.companyId, p.branchId, "");
  const party = p.lookups.vendors.find((v) => v.code === doc.partyCode);
  const shell = useEntryShell({ storageKey: p.kind === "SALES" ? "return.sales" : "return.purchase", docId: doc.id, errors: {}, partyField: "party" });
  const fact = (label: string, value: string | null | undefined, span = 2) => value ? <HField label={label} span={span}><div className="flex h-8 items-center truncate text-[13px] text-slate-800" title={value}>{value}</div></HField> : null;
  const ledgerFy = p.lookups.fiscalYears.find((y) => y.startDate <= doc.noteDate && doc.noteDate <= y.endDate)?.code ?? p.fyCode;
  return (
    <div data-zone="note" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <EntryFrame shell={shell} partyLabel={w.party} partyName={doc.partyName}
        notice={doc.state === "REVERSED" ? <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-900">This return was reversed{doc.reversalVoucherNumber ? <> (voucher <b className="font-mono">{doc.reversalVoucherNumber}</b>)</> : ""}.</p> : undefined}
        onFormKeyDown={(e) => shell.formKeyDown(e, { headerDone: false, ro: true })}
        summary={<HeaderSummary shell={shell} items={[doc.partyName, doc.noteNumber, shownDate(doc.noteDate, p.calendar), doc.invoiceNumber ? `${w.bill} ${doc.invoiceNumber}` : "Without " + w.bill]} trailing={<Pill text={doc.state} tone={doc.state === "POSTED" ? "green" : "red"} />} />}
        header={<WideHeader>
          {fact(w.party, `${doc.partyCode} ${doc.partyName}`, 4)}
          {fact("Return no.", doc.noteNumber)}
          {fact("Return date", shownDate(doc.noteDate, p.calendar))}
          {fact(`Against ${w.bill}`, doc.invoiceNumber ?? `no ${w.bill}`)}
          {fact("Old bill no.", doc.referenceNo)}
          {fact("Old bill date", shownDate(doc.referenceDate, p.calendar))}
          {fact(w.note, doc.partyNoteNo)}
          {fact("Reason", doc.reason, 4)}
          {fact("Voucher", doc.voucherNumber)}
          {fact("Reversal voucher", doc.reversalVoucherNumber)}
        </WideHeader>}
        lines={<div className="lg-card min-h-0 flex-1 overflow-auto p-2"><div className="overflow-x-auto"><table className="xl-table w-full">
            <thead><tr><th className="text-left">#</th><th className="text-left">Product</th><th className="text-right">Qty</th><th className="text-left">Unit</th><th className="text-right">Rate</th><th className="text-right">Amount</th></tr></thead>
            <tbody>
              {doc.lines.map((line) => (
                <tr key={line.id}><td>{line.lineNumber}</td><td>{line.code} {line.description}{line.batchNo ? ` (batch ${line.batchNo})` : ""}</td><td className="text-right tabular-nums">{Number(line.qty)}</td><td>{line.unit}</td><td className="text-right tabular-nums">{money(line.rate)}</td><td className="text-right tabular-nums">{money(line.basicAmount)}</td></tr>
              ))}
            </tbody>
          </table></div></div>}
        below={<div className="shrink-0 px-3 py-2">
          {reversing && doc.state === "POSTED" && (
          <div className="mt-3 flex flex-wrap items-start gap-3 border-t border-slate-200 pt-3">
            <label className="text-[12px]">Reversal date ({p.calendar})<DateInput fieldName="reversalDate" value={date} onChange={setDate} calendar={p.calendar} hasError={false} onBlurField={() => {}} /></label>
            <label className="min-w-[200px] flex-1 text-[12px]">Reason *<input data-field="reversal.reason" className="fld" maxLength={200} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
            <button type="button" disabled={busy} className="btn btn-danger mt-4" onClick={() => void reverse()}>Reverse</button>
            <button type="button" className="btn mt-4" onClick={() => { setReversing(false); setDate(initialDate); setReason(""); }}>Cancel</button>
          </div>
        )}
        </div>}
        partyPanel={<div className="space-y-0.5 px-2 py-1.5 text-[12px]">
          <div className="truncate font-semibold text-ink" title={doc.partyName}>{doc.partyName}</div>
          {party?.paymentTermDays != null && <div className="flex justify-between text-slate-600"><span>{p.kind === "SALES" ? "Credit days" : "Payment terms"}</span><span>{party.paymentTermDays} days</span></div>}
          {party?.creditLimit && <div className="flex justify-between text-slate-600"><span>Credit limit</span><span className="tabular-nums">{money(party.creditLimit)}</span></div>}
        </div>}
        stockPanel={<ProductInfoPanel lookups={p.lookups} productId="" info={noInfo} calendar={p.calendar} currentRate="" />}
        ledger={<VendorLedgerPeek companyId={p.companyId} branchId={p.branchId} branchName={p.branchName} fiscalYear={ledgerFy} date={doc.noteDate} vendorGLId={party ? String(party.id) : ""} subLedgerId="" calendar={p.calendar} />}
        footerMain={<CountStrip items={[["Goods", money(doc.basicAmount)], ...doc.terms.map((t): [string, string] => [t.name, `${t.nature === "DEDUCTIVE" ? "− " : ""}${money(t.amount)}`]), ["Total", money(doc.totalAmount)]]} />}
        footerButtons={doc.state === "POSTED" && !reversing ? <button type="button" data-nav className="btn" onClick={() => setReversing(true)}>Reverse this return</button> : null} />
    </div>
  );
}
