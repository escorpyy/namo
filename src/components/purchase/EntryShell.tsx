import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { RailPanel, useRail, useRailWidth } from "./Rails";
import { formEnterKey } from "./Bits";

/**
 * The shared entry-screen shell. The purchase bill is the model: a wide header that folds into a one-line summary once it is complete,
 * the lines taking the remaining height, remarks, a right-hand Party / Stock panel, a floating ledger peek and a tape footer.
 * Every transaction screen builds on this so the layout, the shortcuts and the flow are the same everywhere.
 *
 *   F8                  header terms            Alt+Shift+V  party field        Alt+Shift+L  first line
 *   Alt+Shift+G         ledger peek (Esc closes) Alt+Shift+S  stock panel        Alt+Shift+H  fold / unfold the header
 */
export type ShellTab = "party" | "stock";

export interface EntryShellOptions {
  /** storage key prefix for the remembered panel state, e.g. "bill", "sales" */
  storageKey: string;
  docId?: number;
  errors: Record<string, string | undefined>;
  /** error keys that do not belong to the header (the header unfolds only for the others) */
  nonHeaderKey?: RegExp;
  /** name of the party field the Alt+Shift+V shortcut jumps to */
  partyField: string;
  /** F8: header terms; leave out when the screen has none */
  onTerms?: () => void;
  /** where Alt+Shift+L and the end of the header go */
  firstLine?: string;
  /** Initial width for the right context rail; persisted user resizing still wins. */
  rightPanelWidth?: number;
}

const DEFAULT_NON_HEADER = /^(L\.|T\.|imp\.)|^lines$|^terms$/;

export function useEntryShell(o: EntryShellOptions) {
  const { storageKey, docId, errors, partyField, firstLine = '[data-field="L.0.p"]' } = o;
  const nonHeader = o.nonHeaderKey ?? DEFAULT_NON_HEADER;
  const narrow = typeof window !== "undefined" && window.innerWidth < 1400;
  const [hdrOff, setHdrOff] = useState(false);
  const [rightOff, setRightOff] = useRail(`${storageKey}.vendor`, narrow);
  const [rightTab, setRightTab] = useState<ShellTab>(() => {
    try { return localStorage.getItem(`${storageKey}.right.tab`) === "stock" ? "stock" : "party"; } catch { return "party"; }
  });
  useEffect(() => { try { localStorage.setItem(`${storageKey}.right.tab`, rightTab); } catch { /* storage is optional */ } }, [storageKey, rightTab]);
  const [partyWidth, setPartyWidth] = useRailWidth(`${storageKey}.vendor`, o.rightPanelWidth);
  const [stockWidth, setStockWidth] = useRailWidth(`${storageKey}.stock`, o.rightPanelWidth);
  const [ledgerPeek, setLedgerPeek] = useState(false);
  const returnFocus = useRef<HTMLElement | null>(null);
  const [focusLine, setFocusLine] = useState(0); // the line the cursor is on drives the stock panel
  const termsRef = useRef(o.onTerms);
  termsRef.current = o.onTerms;

  const closeLedgerPeek = useCallback((restoreFocus: boolean) => {
    setLedgerPeek(false);
    if (restoreFocus) window.requestAnimationFrame(() => { const el = returnFocus.current; if (el?.isConnected) el.focus(); });
  }, []);
  const toggleLedgerPeek = useCallback(() => {
    if (ledgerPeek) { closeLedgerPeek(true); return; }
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setLedgerPeek(true);
  }, [ledgerPeek, closeLedgerPeek]);
  const selectPanel = useCallback((tab: ShellTab) => { setRightTab(tab); setRightOff(false); }, [setRightOff]);

  // every document opens with its header showing, so a saved record can be read at a glance; Alt+Shift+H folds it
  useEffect(() => { setHdrOff(false); }, [docId]);
  // a save that found a problem in a header field opens the header again
  useEffect(() => {
    if (Object.entries(errors).some(([key, message]) => message && !nonHeader.test(key))) setHdrOff(false);
  }, [errors]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.('[role="dialog"]')) return;
      if (e.key === "F8" && !e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
        if (!termsRef.current) return;
        e.preventDefault(); e.stopPropagation();
        if (!e.repeat) termsRef.current();
        return;
      }
      if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey) return;
      const key = e.code.startsWith("Key") ? e.code.slice(3) : e.key.length === 1 ? e.key.toUpperCase() : "";
      if (key === "G") { e.preventDefault(); e.stopPropagation(); toggleLedgerPeek(); return; }
      if (key === "V" || key === "L") {
        e.preventDefault(); e.stopPropagation();
        if (key === "V") setHdrOff(false);
        const sel = key === "V" ? `[data-field="${partyField}"]` : firstLine;
        window.setTimeout(() => document.querySelector<HTMLElement>(`${sel}:not(:disabled)`)?.focus(), 50);
        return;
      }
      if (key === "S") {
        e.preventDefault(); e.stopPropagation();
        if (!rightOff && !ledgerPeek && rightTab === "stock") setRightOff(true); else selectPanel("stock");
        return;
      }
      if (key !== "H") return;
      e.preventDefault(); e.stopPropagation();
      setHdrOff((v) => !v);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [rightOff, rightTab, ledgerPeek, toggleLedgerPeek, partyField, firstLine, selectPanel, setRightOff]);
  useEffect(() => {
    if (!ledgerPeek) return;
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || (e.target as HTMLElement | null)?.closest?.('[role="dialog"]')) return;
      e.preventDefault(); e.stopPropagation();
      closeLedgerPeek(true);
    };
    document.addEventListener("keydown", onEscape, true);
    return () => document.removeEventListener("keydown", onEscape, true);
  }, [ledgerPeek, closeLedgerPeek]);

  /** Enter on the last header field folds the header once it is complete; Remarks Enter flows to terms and Save. */
  const formKeyDown = useCallback((e: ReactKeyboardEvent<HTMLDivElement>, flow: { headerDone: boolean; ro: boolean; hasHeaderTerms?: boolean; openHeaderTerms?: (after: () => void) => void; afterHeader?: string }) => {
    const target = e.target as HTMLElement;
    const focusSave = () => window.setTimeout(() => document.querySelector<HTMLElement>("[data-save-button]:not(:disabled)")?.focus(), 40);
    if (e.key === "Enter" && target.getAttribute("data-field") === "remarks" && !e.nativeEvent.isComposing && !e.altKey && !e.metaKey) {
      if (e.shiftKey && !e.ctrlKey) return; // Shift+Enter: a new line
      e.preventDefault(); e.stopPropagation();
      if (e.repeat) return;
      if (!flow.ro && flow.hasHeaderTerms && flow.openHeaderTerms) flow.openHeaderTerms(focusSave); else focusSave();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && flow.headerDone && target.closest("[data-bill-header-field]")) {
      const fields = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("[data-bill-header-field]"));
      const usable = (field: HTMLElement) => Array.from(field.querySelectorAll<HTMLElement>("input, select, textarea, button, [tabindex]:not([tabindex='-1'])"))
        .some((el) => !("disabled" in el && (el as HTMLInputElement).disabled) && el.getClientRects().length > 0);
      const last = [...fields].reverse().find(usable);
      if (target.closest("[data-bill-header-field]") === last) {
        e.preventDefault(); e.stopPropagation();
        setHdrOff(true);
        const selector = flow.afterHeader ?? firstLine;
        window.setTimeout(() => document.querySelector<HTMLElement>(`${selector}:not(:disabled)`)?.focus(), 50);
        return;
      }
    }
    formEnterKey(e);
  }, [firstLine]);

  return { hdrOff, setHdrOff, rightOff, setRightOff, rightTab, selectPanel, partyWidth, setPartyWidth, stockWidth, setStockWidth, ledgerPeek, toggleLedgerPeek, closeLedgerPeek, focusLine, setFocusLine, formKeyDown };
}
export type EntryShellState = ReturnType<typeof useEntryShell>;

/** Wide header grid: ten columns, labels above controls; fields carry data-bill-header-field for the fold-on-complete flow. */
export function WideHeader({ children, notice }: { children: ReactNode; notice?: ReactNode }) {
  return (
    <div data-bill-header className="lg-scroll min-w-0 overflow-auto border border-slate-200 bg-white [scrollbar-gutter:stable]">
      <div className="grid min-w-[1080px] grid-cols-10 gap-x-2 gap-y-1.5 p-2">{children}</div>
      {notice}
    </div>
  );
}
export function HField({ label, span = 1, required, error, title, children }: { label: ReactNode; span?: number; required?: boolean; error?: string; title?: string; children: ReactNode }) {
  return (
    <div data-bill-header-field className="min-w-0" style={{ gridColumn: `span ${span} / span ${span}` }}>
      <label title={title} className="mb-0.5 block truncate text-[11px] font-semibold leading-tight text-slate-600">{label}{required && <span className="text-rose-600"> *</span>}</label>
      <div className="min-w-0 [&_.fld]:h-8">{children}</div>
      {error && <p role="alert" className="text-[11px] leading-tight text-rose-700">{error}</p>}
    </div>
  );
}

/** The one-line summary a folded header shows. Click it, or press Alt+Shift+H, to open the header again. */
export function HeaderSummary({ shell, onOpen, items, trailing }: { shell?: Pick<EntryShellState, "setHdrOff">; onOpen?: () => void; items: ReactNode[]; trailing?: ReactNode }) {
  return (
    <div className="flex min-h-9 shrink-0 items-center gap-2 overflow-hidden border-b border-slate-200 bg-slate-50 px-3 text-left text-[12px] text-slate-600">
      <button type="button" data-nav="bill-header-summary" aria-expanded={false} onClick={() => (onOpen ? onOpen() : shell?.setHdrOff(false))} className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden text-left hover:text-cobalt-800">
        {items.map((item, i) => <span key={i} className={`${i === 0 ? "shrink-0 font-semibold text-ink" : "truncate"} contents`}>{i > 0 && <span aria-hidden>·</span>}<span className={i === 0 ? "shrink-0 font-semibold text-ink" : "shrink-0"}>{item}</span></span>)}
      </button>
      {trailing}
      <span className="shrink-0 text-[11px] text-cobalt-700">Alt+Shift+H</span>
    </div>
  );
}

export interface EntryFrameProps {
  shell: EntryShellState;
  /** "Vendor" or "Customer": names the first tab and the ledger peek */
  partyLabel: string;
  notice?: ReactNode;
  /** folded summary (HeaderSummary) and the open header */
  summary: ReactNode;
  header: ReactNode;
  lines: ReactNode;
  /** remarks and anything else under the lines */
  below?: ReactNode;
  partyPanel: ReactNode;
  stockPanel: ReactNode;
  /** the body of the floating ledger peek (a VendorLedgerPeek) and the party name for its title */
  ledger: ReactNode;
  partyName?: string;
  footerMain: ReactNode;
  footerButtons: ReactNode;
  onFormKeyDown: (e: ReactKeyboardEvent<HTMLDivElement>) => void;
}

export function EntryFrame(p: EntryFrameProps) {
  const { shell, partyLabel } = p;
  const tabBtn = (active: boolean) => `min-w-0 flex-1 border-b-2 px-1 py-1.5 text-center text-[11.5px] ${active ? "border-cobalt-700 bg-cobalt-50 font-semibold text-cobalt-900" : "border-transparent text-slate-600 hover:bg-slate-50"}`;
  return (
    <>
      <section data-purchase-document className="flex min-h-0 min-w-0 flex-1 flex-col">
        {p.notice && <div className="shrink-0 px-5 pt-3">{p.notice}</div>}
        <div data-zone="form" onKeyDown={p.onFormKeyDown} className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {shell.hdrOff ? p.summary : <div className="shrink-0 border-b border-slate-200 bg-white">{p.header}</div>}
          <div className="flex min-h-0 min-w-0 flex-1"
            onFocusCapture={(e) => { const row = (e.target as HTMLElement).closest<HTMLElement>('[data-grid="lines"] [data-row]'); if (row?.dataset.row !== undefined) shell.setFocusLine(Number(row.dataset.row)); }}>
            <div className="lg-scroll flex min-h-0 min-w-0 flex-1 flex-col overflow-auto [scrollbar-gutter:stable]">
              <section aria-label="Lines" className="flex min-h-[240px] flex-1 flex-col [&>.lg-card]:min-h-0 [&>.lg-card]:flex-1 [&>.lg-card]:rounded-none">{p.lines}</section>
              {p.below}
            </div>
            <RailPanel side="right" label={`${partyLabel} context`} collapsed={shell.rightOff} onToggle={() => shell.setRightOff((v) => !v)} shortcut="Alt+Shift+S"
              width={shell.rightTab === "party" ? shell.partyWidth : shell.stockWidth} onWidthChange={shell.rightTab === "party" ? shell.setPartyWidth : shell.setStockWidth}
              className="h-full min-h-0 !rounded-none !border-slate-200">
              <div className="flex min-h-full flex-col">
                <div role="group" aria-label={`${partyLabel} context views`} className="flex shrink-0 border-b border-slate-200">
                  <button type="button" data-nav aria-pressed={shell.rightTab === "party"} onClick={() => shell.selectPanel("party")} title={`${partyLabel} panel; Alt+Shift+V jumps to the ${partyLabel.toLowerCase()} field`} className={tabBtn(shell.rightTab === "party")}><span className="truncate">{partyLabel}</span></button>
                  <button type="button" data-nav aria-pressed={shell.rightTab === "stock"} onClick={() => shell.selectPanel("stock")} title="Stock and product details (Alt+Shift+S)" className={tabBtn(shell.rightTab === "stock")}><span className="truncate">Stock</span></button>
                  <button type="button" data-nav aria-pressed={shell.ledgerPeek} onClick={shell.toggleLedgerPeek} title={`${partyLabel} ledger peek window (Alt+Shift+G; press again or Esc to close)`} className={tabBtn(shell.ledgerPeek)}><span className="truncate">Ledger</span></button>
                </div>
                {shell.rightTab === "party" ? <div className="min-h-0 flex-1">{p.partyPanel}</div> : <div className="min-h-0 flex-1 [&>div]:!px-2 [&>div]:!py-1.5">{p.stockPanel}</div>}
              </div>
            </RailPanel>
          </div>
        </div>
        <footer className="tape flex shrink-0 flex-wrap items-center justify-between gap-x-5 gap-y-2 px-5 py-3">
          <div className="min-w-0 flex-1">{p.footerMain}</div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{p.footerButtons}</div>
        </footer>
      </section>
      {shell.ledgerPeek && createPortal(
        <aside aria-label={`${partyLabel} ledger peek`} data-ledger-peek
          className="fixed bottom-20 right-4 z-[70] flex h-[min(68vh,560px)] w-[min(640px,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-slate-300 bg-white shadow-2xl shadow-slate-900/25 ring-1 ring-slate-900/5">
          <header className="flex h-10 shrink-0 items-center justify-between gap-2 bg-slate-900 px-3.5 text-white">
            <div className="min-w-0 truncate text-[13px] font-semibold">{partyLabel} ledger{p.partyName ? <span className="font-normal text-slate-300"> · {p.partyName}</span> : null}</div>
            <div className="flex shrink-0 items-center gap-2 text-[10px] text-slate-300">
              <kbd className="rounded border border-white/20 px-1 py-0.5">Alt+Shift+G</kbd><kbd className="rounded border border-white/20 px-1 py-0.5">Esc</kbd>
              <button type="button" onClick={() => shell.closeLedgerPeek(true)} aria-label={`Close ${partyLabel.toLowerCase()} ledger`} className="grid h-7 w-7 place-items-center rounded hover:bg-white/10"><X size={16} /></button>
            </div>
          </header>
          <div className="min-h-0 flex-1 overflow-auto [&>div]:!px-2 [&>div]:!py-1.5">{p.ledger}</div>
        </aside>, document.body)}
    </>
  );
}

/** Save / Cancel while editing; New / Edit / Delete (and the screen's own actions) when the document is only being viewed. */
export function EntryButtons({ s, doc, ro, canEdit, canDelete, onNew, onClose, tabId, actions }: {
  s: { saving: boolean; mode: string; save: () => Promise<boolean> | Promise<unknown>; cancel: () => void; guard: (fn: () => void) => void; edit: () => void; askDelete: () => void };
  doc: unknown; ro: boolean; canEdit: boolean; canDelete: boolean; onNew: () => void; onClose: (tabId: number) => void; tabId: number; actions?: ReactNode;
}) {
  return !ro ? (
    <>
      <button data-nav data-save-button className="btn btn-primary" disabled={s.saving} onClick={() => void s.save()}>{s.mode === "edit" ? "Update" : "Save"} <span className="kbd">Ctrl+S</span></button>
      <button data-nav className="btn" onClick={() => (doc ? s.cancel() : s.guard(() => onClose(tabId)))}>Cancel {doc ? <span className="kbd">Esc</span> : null}</button>
    </>
  ) : (
    <>
      <button data-nav className="btn" onClick={onNew}>New <span className="kbd">F3</span></button>
      <button data-nav className="btn" disabled={!canEdit} onClick={s.edit}>Edit <span className="kbd">F2</span></button>
      <button data-nav className="btn" disabled={!canDelete} onClick={s.askDelete}>Delete <span className="kbd">Ctrl+Del</span></button>
      {actions ? <><span className="tape-sep mx-1" />{actions}</> : null}
    </>
  );
}

/** Footer figures for documents without money totals (challans, orders by quantity). */
export function CountStrip({ items }: { items: [string, ReactNode][] }) {
  return <div className="flex flex-wrap items-center gap-x-6 gap-y-1">{items.map(([k, v]) => <div key={k} className="flex flex-col"><span className="text-[12px] font-medium text-white/65">{k}</span><span className="text-[15px] font-semibold leading-tight tabular-nums text-white">{v}</span></div>)}</div>;
}

import { useMemo } from "react";
import { MasterReferencePicker, type ReferenceOption } from "../MasterReferencePicker";
import type { PLookups } from "../../api";
import { focusStep } from "./Bits";

export const EMPTY_LOOKUPS: PLookups = { vendors: [], subLedgers: [], agents: [], locations: [], units: [], products: [], terms: [], fiscalYears: [] } as unknown as PLookups;

/** Customer ledger picker (the sales-side twin of VendorPicker); fieldName customerGLId so Alt+Shift+V finds it. */
export function CustomerPicker({ customers, value, onChange, readOnly, error, contextKey }: { customers: ReferenceOption[]; value: string; onChange: (v: string) => void; readOnly: boolean; error?: string; contextKey: string }) {
  return (
    <MasterReferencePicker fieldName="customerGLId" label="Customer ledger" scopeKey="customer-ledgers" contextKey={contextKey} placeholder="Choose customer ledger…" required value={value} hasError={!!error} options={customers} disabled={readOnly}
      createMaster={{ key: "party", defaults: { glType: "CUSTOMER" }, valueFrom: (r: Record<string, unknown>) => String(r.generalLedgerId ?? r.id) } as never}
      onChange={onChange} onCommit={(el, dir) => focusStep(el, dir)} />
  );
}

/** Customer, sub-ledger and salesperson pick-lists for a sales document (customers arrive in the vendors slot of the shared lookups). */
export function useCustomerOptions(lk: PLookups, customerGLId: string) {
  const customer = lk.vendors.find((v) => String(v.id) === customerGLId);
  const customers = useMemo<ReferenceOption[]>(() => lk.vendors.map((v) => ({ value: String(v.id), label: `${v.code} — ${v.name}`, code: v.code, name: v.name, detail: v.requiresSubLedger ? "Requires sub ledger" : "Customer ledger", isActive: v.isActive })), [lk.vendors]);
  const subs = useMemo<ReferenceOption[]>(() => lk.subLedgers.filter((x) => String(x.generalLedgerId) === customerGLId).map((x) => ({ value: String(x.id), label: `${x.code} — ${x.name}`, code: x.code, name: x.name, detail: customer?.name ? `For ${customer.name}` : "Sub ledger", isActive: x.isActive })), [lk.subLedgers, customerGLId, customer?.name]);
  const agents = useMemo<ReferenceOption[]>(() => lk.agents.map((a) => ({ value: String(a.id), label: `${a.code} — ${a.name}`, code: a.code, name: a.name, isActive: a.isActive })), [lk.agents]);
  return { customer, customers, subs, agents };
}
