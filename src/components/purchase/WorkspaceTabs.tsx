import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Plus, X } from "lucide-react";
import type { ReactNode } from "react";

export interface WorkspaceTab { id: number; title: string; dirty: boolean }
export interface WorkspaceRecordNavigation { ids: number[]; currentId: number | null; onNavigate: (id: number) => void; viewOnly?: boolean }

function RecordNavigation({ ids, currentId, onNavigate, viewOnly = false }: WorkspaceRecordNavigation) {
  const index = currentId == null ? -1 : ids.indexOf(currentId);
  const move = (to: number) => { if (to >= 0 && to < ids.length && ids[to] !== currentId) onNavigate(ids[to]); };
  const button = (label: string, Icon: typeof ChevronLeft, to: number, disabled: boolean) => (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={() => move(to)}
      className="grid h-7 w-7 shrink-0 place-items-center rounded border border-slate-200 bg-white text-slate-600 hover:border-cobalt-300 hover:text-cobalt-800 disabled:cursor-not-allowed disabled:opacity-35"><Icon size={15} /></button>
  );
  return (
    <div role="group" aria-label="Browse transaction records" className="flex shrink-0 items-center gap-1 border-r border-slate-200 pr-3">
      {button("First record", ChevronsLeft, 0, ids.length === 0 || index === 0)}
      {button("Previous record", ChevronLeft, index - 1, index <= 0)}
      <span className="min-w-[64px] px-1 text-center text-[11.5px] tabular-nums text-slate-500" aria-live="polite">{index >= 0 ? `${index + 1} / ${ids.length}` : `${viewOnly ? "View" : "New"} · ${ids.length}`}</span>
      {button("Next record", ChevronRight, index + 1, index < 0 || index >= ids.length - 1)}
      {button("Last record", ChevronsRight, ids.length - 1, ids.length === 0 || index === ids.length - 1)}
    </div>
  );
}

// The strip across the top of a transaction workspace: record controls, open-document tabs, and New.
export function WorkspaceTabs({ ariaLabel, active, tabs, onSelect, onClose, onNew, newTitle, navigation, rightContent }: {
  ariaLabel: string; active: "list" | number;
  tabs: WorkspaceTab[]; onSelect: (id: number) => void; onClose: (id: number) => void; onNew: () => void; newTitle: string;
  navigation: WorkspaceRecordNavigation;
  rightContent?: ReactNode;
}) {
  const base = "relative flex h-9 items-center gap-2 rounded-t-lg border border-b-0 px-3.5 text-[13px] transition-colors";
  const tone = (selected: boolean) => selected
    ? "z-10 -mb-px border-slate-200 border-t-[3px] border-t-cobalt-700 bg-white font-semibold text-ink shadow-tab"
    : "border-transparent text-slate-600 hover:bg-white/60 hover:text-ink";
  return (
    <div role="tablist" aria-label={ariaLabel} className="lg-scroll flex shrink-0 items-end gap-1 overflow-x-auto border-b border-slate-200 bg-canvas px-5 pt-2.5">
      <RecordNavigation {...navigation} />
      {tabs.map((t) => {
        const selected = active === t.id;
        return (
          <div key={t.id} className={`${base} ${tone(selected)} pr-1.5`}>
            <button type="button" role="tab" aria-selected={selected} onClick={() => onSelect(t.id)} className="flex max-w-[190px] items-center gap-2 truncate font-[inherit]" title={t.title}>
              <span className="truncate font-mono text-[12.5px]">{t.title}</span>
              {t.dirty && <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" title="Unsaved changes" aria-label="unsaved changes" />}
            </button>
            <button type="button" onClick={() => onClose(t.id)} aria-label={`Close ${t.title} (Alt+W)`} title="Close tab (Alt+W)"
              className="grid h-5 w-5 place-items-center rounded text-slate-400 hover:bg-slate-100 hover:text-ink"><X size={12} /></button>
          </div>
        );
      })}
      <button type="button" onClick={onNew} title={newTitle} aria-label={newTitle}
        className="mb-1 ml-1 grid h-7 w-7 place-items-center rounded-md text-slate-500 hover:bg-white hover:text-cobalt-700"><Plus size={16} /></button>
      {rightContent && <><span className="min-w-2 flex-1" />{rightContent}</>}
    </div>
  );
}

// What a list shows when nothing matches: say what to do next instead of leaving a blank panel.
export function EmptyList({ icon, title, hint }: { icon: React.ReactNode; title: string; hint: string }) {
  return (
    <div className="grid place-items-center px-6 py-16 text-center">
      <div className="max-w-[320px]">
        <div className="mx-auto mb-3 grid h-11 w-11 place-items-center rounded-full bg-slate-100 text-slate-400">{icon}</div>
        <p className="text-[14px] font-semibold text-ink">{title}</p>
        <p className="mt-1 text-[12.5px] leading-relaxed text-slate-500">{hint}</p>
      </div>
    </div>
  );
}
