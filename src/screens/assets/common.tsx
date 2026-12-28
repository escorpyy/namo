import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { formEnterKey } from "../../components/purchase/Bits";
import { fmtMinor, minor } from "../../lib/ledgerReportLayout";
import { adToBs } from "../../lib/nepaliDate";
import { fyOf, parseBs } from "../../../shared/depreciation";

export const input = "h-8 w-full rounded border border-slate-300 bg-white px-2 text-[13px] disabled:bg-slate-100 disabled:text-slate-500";
export const th = "border border-slate-300 bg-slate-700 px-2 py-2 text-center font-semibold text-white";
export const td = "border border-slate-300 px-2 py-1.5";
export const num = `${td} whitespace-nowrap text-right tabular-nums`;
export const money = (v: string) => fmtMinor(minor(v));
export const total = (values: string[]) => fmtMinor(values.reduce((a, v) => a + minor(v), 0n));
/** The BS year the app's chosen fiscal year starts in. */
export const fyFrom = (fyStart: string) => fyOf(parseBs(adToBs(fyStart.slice(0, 10)) ?? "2083.04.01"));

export function download(name: string, rows: (string | number)[][]) {
  const cell = (v: string | number) => `"${String(v).replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`;
  const url = URL.createObjectURL(new Blob(["\ufeff" + rows.map((r) => r.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
}

/** A form in a popup with the app's keyboard flow: Enter moves on, Ctrl+S saves, Esc closes. */
export function FormDialog(p: { title: string; action: string; busy: boolean; error: string; onClose: () => void; onSave: () => void; wide?: boolean; children: ReactNode }) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => { form.current?.querySelector<HTMLElement>("input:not([readonly]):not(:disabled), select:not(:disabled)")?.focus(); }, []);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-3"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); p.onClose(); }
        else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); e.stopPropagation(); form.current?.requestSubmit(); }
      }}>
      <div role="dialog" aria-modal="true" aria-label={p.title} className={`flex max-h-[calc(100vh-1.5rem)] w-full ${p.wide ? "max-w-5xl" : "max-w-2xl"} flex-col rounded-lg bg-white text-[13px] shadow-2xl`}>
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-4 py-2.5">
          <h2 className="text-[15px] font-semibold">{p.title}</h2>
          <button type="button" aria-label="Close" onClick={p.onClose}><X size={16} /></button>
        </div>
          <form ref={form} data-purchase-document onKeyDown={formEnterKey} onSubmit={(e) => { e.preventDefault(); if (!p.busy) p.onSave(); }} className={`min-h-0 flex-1 overflow-y-auto ${p.wide ? "grid grid-cols-3" : "grid grid-cols-2"} gap-3 p-4`}>
          {p.children}
          {p.error && <p role="alert" className="col-span-full text-rose-700">{p.error}</p>}
          <div className="col-span-full flex justify-end gap-2 border-t border-slate-200 pt-3">
            <button type="button" className="h-8 rounded border border-slate-300 px-3" onClick={p.onClose}>Cancel <span className="kbd">Esc</span></button>
            <button data-nav className="h-8 rounded bg-slate-800 px-3 text-white disabled:opacity-50" disabled={p.busy}>{p.action} <span className="kbd !text-slate-800">Ctrl+S</span></button>
          </div>
        </form>
      </div>
    </div>
  );
}
