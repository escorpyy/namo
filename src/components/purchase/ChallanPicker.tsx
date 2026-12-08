import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { PListRow } from "../../api";
import { adToBs } from "../../lib/nepaliDate";
import { dotDate } from "../DateInput";
import { focusStep, money } from "./Bits";

// The Challan field of a purchase bill: it shows only the challan number. Enter / Space / F4 / ↓ or a click opens a dialog of the
// confirmed challans that still have quantity left to bill (for the chosen vendor, when there is one). Backspace / Delete clears it.

const left = (c: PListRow) => Number(c.totalQty ?? 0) - Number(c.billedQty ?? 0);
/** confirmed challans with something left to bill; the one already on the bill always stays */
export const pendingChallans = (rows: PListRow[], vendorGLId: string, currentId: string) =>
  rows.filter((c) => String(c.id) === currentId || ((!vendorGLId || String(c.vendorGLId) === vendorGLId) && left(c) > 0));

export function ChallanField({ value, number, rows, vendorGLId, disabled, hasError, calendar, onPick }: {
  value: string; number: string; rows: PListRow[]; vendorGLId: string; disabled: boolean; hasError: boolean; calendar: "BS" | "AD"; onPick: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const list = useMemo(() => pendingChallans(rows, vendorGLId, value), [rows, vendorGLId, value]);
  const close = (moveOn: boolean) => {
    setOpen(false);
    window.requestAnimationFrame(() => { if (ref.current) { if (moveOn) focusStep(ref.current, 1); else ref.current.focus(); } });
  };
  return (
    <>
      <input ref={ref} data-nav data-field="purchaseChallanId" readOnly role="combobox" aria-haspopup="dialog" aria-expanded={open} aria-label="Challan" disabled={disabled}
        value={number} placeholder={list.length ? `— (${list.length} pending)` : "— (none)"} title={number ? `Challan ${number}` : "Pick a challan to bill (Enter)"}
        className={`fld min-w-0 cursor-pointer font-mono ${hasError ? "fld-err" : ""}`}
        onFocus={(e) => e.currentTarget.select()} onClick={() => !disabled && setOpen(true)}
        onKeyDown={(e) => {
          if (e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return;
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault(); e.stopPropagation();
            if (!value && list.length) setOpen(true); else focusStep(e.currentTarget, 1); // nothing to pick, or already picked: carry on
          } else if (e.key === " " || e.key === "F4" || e.key === "ArrowDown") { e.preventDefault(); e.stopPropagation(); setOpen(true); }
          else if ((e.key === "Backspace" || e.key === "Delete") && value) { e.preventDefault(); onPick(""); }
        }} />
      {open && <ChallanDialog rows={list} current={value} calendar={calendar} onClose={() => close(false)} onSkip={() => close(true)}
        onPick={(id) => { setOpen(false); onPick(id); }} />}
    </>
  );
}

function ChallanDialog({ rows, current, calendar, onPick, onClose, onSkip }: { rows: PListRow[]; current: string; calendar: "BS" | "AD"; onPick: (id: string) => void; onClose: () => void; onSkip: () => void }) {
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? rows.filter((c) => [c.challanNumber, c.vendorName, c.vendorChallanNo, c.orderNumber].some((v) => String(v ?? "").toLowerCase().includes(t))) : rows;
  }, [rows, q]);
  const [active, setActive] = useState(() => Math.max(0, rows.findIndex((c) => String(c.id) === current)));
  useEffect(() => { setActive((a) => Math.min(a, Math.max(0, shown.length - 1))); }, [shown.length]);
  const live = useRef({ shown, active, onPick, onClose, onSkip });
  live.current = { shown, active, onPick, onClose, onSkip };
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => { listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" }); }, [active, shown]);
  // window capture, like the other dialogs: the screen's own shortcuts must not fire while this is open
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { shown: r, active: a } = live.current;
      const move = (to: number) => { e.preventDefault(); setActive(Math.max(0, Math.min(to, r.length - 1))); };
      if (e.isComposing) return;
      if (e.key === "Escape") { e.preventDefault(); live.current.onClose(); }
      else if (e.key === "ArrowDown") move(a + 1);
      else if (e.key === "ArrowUp") move(a - 1);
      else if (e.key === "PageDown") move(a + 8);
      else if (e.key === "PageUp") move(a - 8);
      else if (e.key === "Enter") { e.preventDefault(); if (r[a]) live.current.onPick(String(r[a].id)); }
      else if (e.key === "Tab") e.preventDefault();
      else if (e.key === "F2" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") || e.key === "F3" || e.key === "F6") e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  const date = (v: unknown) => { const s = String(v ?? "").slice(0, 10); return dotDate(calendar === "BS" ? adToBs(s) ?? s : s); };
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/45 p-2 sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); onClose(); } }}>
      <div role="dialog" aria-modal="true" aria-labelledby="challan-pick-title" className="flex max-h-[calc(100dvh-1rem)] w-[min(1100px,calc(100vw-1rem))] flex-col border border-slate-500 bg-white shadow-xl sm:max-h-[calc(100dvh-2rem)] sm:w-[min(1100px,calc(100vw-2rem))]">
        <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-2">
          <h2 id="challan-pick-title" className="flex-1 text-[14px] font-semibold text-ink">Challans to bill</h2>
          <button type="button" className="btn h-7" onClick={onSkip} title="Bill without a challan">No challan</button>
          <button type="button" className="btn h-7 w-7 justify-center p-0" aria-label="Close" title="Close (Esc)" onClick={onClose}><X size={14} /></button>
        </div>
        <div className="border-b border-slate-200 px-3 py-2">
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search number, vendor, vendor challan no or order…" aria-label="Search challans" className="fld h-8" />
        </div>
        <div ref={listRef} role="listbox" aria-label="Pending challans" className="lg-scroll min-h-0 flex-1 overflow-auto">
          <div className="xl-head lg-th grid grid-cols-[90px_minmax(0,1fr)_72px] text-[12px] sm:grid-cols-[100px_78px_minmax(140px,1fr)_78px_92px] lg:grid-cols-[110px_96px_minmax(140px,1fr)_110px_90px_110px]">
            <span>Challan</span><span className="hidden text-right sm:block">Date ({calendar})</span><span>Vendor</span><span className="hidden lg:block">Order</span><span className="text-right">Left qty</span><span className="hidden text-right sm:block">Amount</span>
          </div>
          {shown.length === 0 && <p className="px-3 py-6 text-center text-[13px] text-slate-500">{rows.length ? "No challan matches." : "No confirmed challan is waiting to be billed."}</p>}
          {shown.map((c, i) => (
            <div key={c.id} role="option" aria-selected={i === active} data-active={i === active} onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); onPick(String(c.id)); }}
              className={`grid cursor-pointer grid-cols-[90px_minmax(0,1fr)_72px] items-center border-b border-slate-100 px-2 py-1.5 text-[12.5px] sm:grid-cols-[100px_78px_minmax(140px,1fr)_78px_92px] lg:grid-cols-[110px_96px_minmax(140px,1fr)_110px_90px_110px] ${i === active ? "bg-cobalt-50 ring-2 ring-inset ring-cobalt-700" : "hover:bg-slate-50"}`}>
              <span className="truncate font-mono font-semibold text-cobalt-800">{c.challanNumber}{String(c.id) === current && <span className="ml-1 font-sans text-[10.5px] font-normal text-slate-500">(on bill)</span>}</span>
              <span className="hidden text-right tabular-nums text-slate-600 sm:block">{date(c.challanDate)}</span>
              <span className="truncate px-2 text-ink">{c.vendorName}{c.vendorChallanNo ? <span className="text-slate-500"> · {c.vendorChallanNo}</span> : null}</span>
              <span className="hidden truncate text-slate-600 lg:block">{c.orderNumber ?? "—"}</span>
              <span className="text-right tabular-nums">{String(+Math.max(0, left(c)).toFixed(6))}</span>
              <span className="hidden text-right tabular-nums sm:block">{money(String(c.totalAmount ?? "0"))}</span>
            </div>
          ))}
        </div>
        <p className="border-t border-slate-200 px-3 py-1.5 text-[11.5px] text-slate-500">↑ ↓ move · Enter pick · Esc close</p>
      </div>
    </div>,
    document.body,
  );
}
