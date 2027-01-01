import { useCallback, useEffect, useRef, useState } from "react";
import { Banknote, BookOpen, BookText, FileText, Plus, ReceiptText, RotateCw, Scale, Search, ShoppingCart, Trash2, X, type LucideIcon } from "lucide-react";
import { api } from "../api";
import type { ContextData } from "../types";
import { Header } from "../components/Header";
import { Sidebar, READY_SCREEN_OPTIONS } from "../components/Sidebar";
import { CommandPalette, type PaletteItem } from "../components/CommandPalette";
import { LedgerJobWatcher } from "../components/LedgerJobWatcher";
import { useDialog } from "../components/Dialog";
import { PALETTE_ITEMS } from "./paletteItems";
import { draftKeys, isRefreshKey, type TabIntent } from "./bridge";
import { homeTabColor, tabColor } from "./tabColors";

interface Tab { id: string; screen: string; companyId: number; branchId: number; fyId: number }
interface Workspace { id: string; name: string; companyId: number; tabs: Tab[]; active: string; last?: string }
interface State { workspaces: Workspace[]; current: string }

const KEY = "namo-workspaces";
const uid = () => Math.random().toString(36).slice(2, 10);
const label = (screen: string) => READY_SCREEN_OPTIONS.find((s) => s.id === screen)?.label ?? screen;
const sectionName = (screen: string) => READY_SCREEN_OPTIONS.find((s) => s.id === screen)?.section;
const isEntry = (screen: string) => READY_SCREEN_OPTIONS.find((s) => s.id === screen)?.section === "Transactions";
const QUICK = ["sales-invoices", "purchase-bills", "cash-bank", "journal", "opening-balance"];
const ICONS: Record<string, LucideIcon> = { "sales-invoices": ReceiptText, "purchase-bills": ShoppingCart, "cash-bank": Banknote, journal: BookOpen, "opening-balance": Scale, ledger: BookText };
const tile = (screen: string) => {
  const Icon = ICONS[screen] ?? FileText;
  return <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-cobalt-50 text-cobalt-600"><Icon size={19} strokeWidth={1.6} aria-hidden="true" /></span>;
};
/** The house on the doorway-shaped HOME tab; takes the tab's text colour. */
const HomeDoor = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2 12 12 3l10 9M5 10v11h14V10M16 6V3h3v6M10 21v-6h4v6" />
  </svg>
);
const blank = (companyId: number, name = "My work"): Workspace => ({ id: uid(), name, companyId, tabs: [], active: "home" });
const load = (): State => {
  try { const s = JSON.parse(localStorage.getItem(KEY) ?? "null"); if (s?.workspaces) return s; } catch { /* start fresh */ }
  return { workspaces: [], current: "" };
};
const defaults = (c: ContextData["companies"][number]) => ({
  companyId: c.id,
  branchId: (c.branches.find((b) => b.isHeadOffice) ?? c.branches[0])?.id ?? 0,
  fyId: (c.fiscalYears.find((y) => y.isCurrent) ?? c.fiscalYears[0])?.id ?? 0,
});

export default function Shell() {
  const [ctx, setCtx] = useState<ContextData | null>(null);
  const [error, setError] = useState("");
  const [state, setState] = useState<State>(load);
  const [pick, setPick] = useState({ companyId: 0, branchId: 0, fyId: 0 });
  const [palette, setPalette] = useState(false);
  const [name, setName] = useState("");
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("sb-collapsed") === "1");
  const [calendar, setCalendar] = useState<"BS" | "AD">(() => (localStorage.getItem("cal") as "BS" | "AD") ?? "BS");
  const [, tick] = useState(0);
  const [reloads, setReloads] = useState<Record<string, number>>({}); // a new number remounts that tab's frame
  const reloading = useRef(false);
  const frames = useRef(new Map<string, HTMLIFrameElement>());
  const visited = useRef(new Set<string>());
  const intents = useRef(new Map<string, TabIntent>());
  const dlg = useDialog();

  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* keep working in memory */ } }, [state]);
  useEffect(() => { const t = window.setInterval(() => tick((n) => n + 1), 1000); return () => window.clearInterval(t); }, []);

  const refresh = useCallback(async (selectCompany?: number) => {
    const d = await api.context();
    if (!d.companies.length) throw new Error("No company found. Run the database seed first.");
    setCtx(d);
    setPick((p) => {
      const c = d.companies.find((x) => x.id === (selectCompany ?? p.companyId)) ?? d.companies[0];
      return !selectCompany && c.id === p.companyId ? p : defaults(c);
    });
    setState((s) => {
      let workspaces = s.workspaces.filter((w) => d.companies.some((c) => c.id === w.companyId));
      let cur = workspaces.find((w) => (selectCompany ? w.companyId === selectCompany : w.id === s.current));
      if (!cur) { cur = blank(selectCompany ?? d.companies[0].id); workspaces = [...workspaces, cur]; }
      return { workspaces, current: cur.id };
    });
  }, []);
  const start = useCallback(() => { setError(""); refresh().catch((e: Error) => setError(e.message)); }, [refresh]);
  useEffect(start, [start]);

  const ws = state.workspaces.find((w) => w.id === state.current);
  const tab = ws?.tabs.find((t) => t.id === ws.active);
  const context = tab ?? pick;
  if (tab) visited.current.add(tab.id);
  useEffect(() => { if (ws && ws.companyId !== pick.companyId && ctx) { const c = ctx.companies.find((x) => x.id === ws.companyId); if (c) setPick(defaults(c)); } }, [ws, ctx, pick.companyId]);

  const patch = (fn: (w: Workspace) => Workspace) => setState((s) => ({ ...s, workspaces: s.workspaces.map((w) => (w.id === s.current ? fn(w) : w)) }));
  const activate = (id: string) => patch((w) => ({ ...w, active: id, last: id === "home" ? w.last : id }));
  const open = (screen: string, intent?: TabIntent, at = context) => {
    const same = !intent && !isEntry(screen) && ws?.tabs.find((t) => t.screen === screen && t.companyId === at.companyId && t.branchId === at.branchId && t.fyId === at.fyId);
    if (same) return activate(same.id);
    const next: Tab = { id: uid(), screen, companyId: at.companyId, branchId: at.branchId, fyId: at.fyId };
    if (intent) intents.current.set(next.id, intent);
    patch((w) => ({ ...w, tabs: [...w.tabs, next], active: next.id, last: next.id }));
  };

  // + opens another tab of the screen you were last on.
  const addAnother = () => {
    const from = tab ?? ws?.tabs.find((t) => t.id === ws.last) ?? ws?.tabs[ws.tabs.length - 1];
    if (!from) {
      if (collapsed) window.namoShell!.toggleSidebar();
      return void dlg.info("Choose a screen from the left menu first.", { title: "Nothing opened yet" });
    }
    const next: Tab = { ...from, id: uid() };
    patch((w) => ({ ...w, tabs: [...w.tabs, next], active: next.id, last: next.id }));
  };

  const isDirty = (id: string) => !!frames.current.get(id)?.contentWindow?.namoDirty?.() || draftKeys(id).length > 0;
  const confirmLoss = async (ids: string[], title: string) =>
    !ids.some(isDirty) || dlg.confirm("Unsaved entries will be discarded.", { title, variant: "warning", confirmLabel: "Discard", cancelLabel: "Keep" });
  const discard = (ids: string[]) => ids.forEach((id) => { draftKeys(id).forEach((k) => localStorage.removeItem(k)); frames.current.delete(id); visited.current.delete(id); intents.current.delete(id); });
  const close = async (id: string) => {
    if (!(await confirmLoss([id], "Close this tab?"))) return;
    patch((w) => {
      const at = w.tabs.findIndex((t) => t.id === id), tabs = w.tabs.filter((t) => t.id !== id);
      return { ...w, tabs, active: w.active === id ? tabs[Math.max(0, at - 1)]?.id ?? "home" : w.active };
    });
    discard([id]);
  };
  const removeWorkspace = async (w: Workspace) => {
    if (!(await dlg.confirm(`Delete workspace "${w.name}" and close its tabs? Unsaved entries in it will be discarded.`, { title: "Delete workspace?", variant: "warning", confirmLabel: "Delete", cancelLabel: "Keep" }))) return;
    discard(w.tabs.map((t) => t.id));
    setState((s) => ({ ...s, workspaces: s.workspaces.filter((x) => x.id !== w.id) }));
  };
  const addWorkspace = () => {
    if (!name.trim()) return;
    const w = blank(pick.companyId, name.trim());
    setState((s) => ({ workspaces: [...s.workspaces, w], current: w.id }));
    setName("");
  };

  // Refresh the tab in view; on HOME, the company list.
  const reload = async () => {
    if (reloading.current) return;
    if (!tab) return void refresh().catch((e: Error) => void dlg.error(e.message));
    const own = frames.current.get(tab.id)?.contentWindow?.namoRefresh;
    if (own) return own();
    reloading.current = true;
    try {
      if (!(await confirmLoss([tab.id], "Refresh this tab?"))) return;
      draftKeys(tab.id).forEach((k) => localStorage.removeItem(k));
      frames.current.delete(tab.id);
      setReloads((r) => ({ ...r, [tab.id]: (r[tab.id] ?? 0) + 1 }));
    } finally { reloading.current = false; }
  };

  window.namoShell = {
    reload: () => void reload(),
    open: (screen, intent) => open(screen, intent),
    intent: (id) => intents.current.get(id),
    companyCreated: (id, screen) => { refresh(id).then(() => window.setTimeout(() => window.namoShell!.open(screen), 0)).catch((e: Error) => void dlg.error(e.message)); },
    contextChanged: () => { refresh().catch((e: Error) => void dlg.error(e.message)); },
    toggleSidebar: () => setCollapsed((c) => { localStorage.setItem("sb-collapsed", c ? "0" : "1"); return !c; }),
  };

  // A tab coming back into view: give it the keyboard and reload its pick-lists (a master may have been added in another tab).
  useEffect(() => {
    const w = tab && frames.current.get(tab.id)?.contentWindow;
    if (w) { w.focus(); w.namoReload?.(); }
  }, [tab?.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isRefreshKey(e)) { e.preventDefault(); if (!e.repeat) window.namoShell?.reload(); return; }
      const k = e.key.toLowerCase();
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || (k !== "k" && k !== "b")) return;
      e.preventDefault();
      if (k === "k") setPalette((v) => !v); else window.namoShell!.toggleSidebar();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (error) return <div className="h-full grid place-items-center text-center"><div><p className="mb-3 text-slate-600">{error}</p><button type="button" className="btn btn-primary" onClick={start}>Try again</button></div></div>;
  if (!ctx || !ws) return <div className="h-full grid place-items-center text-slate-500">Loading…</div>;

  const goCompany = (id: number) => {
    const c = ctx.companies.find((x) => x.id === id)!;
    setPick(defaults(c));
    setState((s) => {
      const found = s.workspaces.find((w) => w.companyId === id) ?? blank(id);
      return { workspaces: s.workspaces.includes(found) ? s.workspaces : [...s.workspaces, found], current: found.id };
    });
  };
  // Branch and fiscal year apply to tabs opened from now on; a tab already open keeps the books it was opened in.
  const change = (part: { branchId?: number; fyId?: number }) => { setPick({ ...context, ...part }); activate("home"); };
  const where = (t: Tab) => {
    const c = ctx.companies.find((x) => x.id === t.companyId);
    return `${c?.name ?? "?"} · ${t.branchId === 0 ? "All branches" : c?.branches.find((b) => b.id === t.branchId)?.name ?? "-"} · FY ${c?.fiscalYears.find((y) => y.id === t.fyId)?.code ?? "-"}`;
  };
  const select = (item: PaletteItem) => {
    const n = Date.now();
    if (item.reportPreset && item.screenId) open(item.screenId, { reportIntent: { screenId: item.screenId, preset: item.reportPreset, n } });
    else if (item.recordId != null && item.screenId) open(item.screenId, { masterOpenReq: { screen: item.screenId, recordId: item.recordId, n } });
    else open(item.id);
  };
  const src = (t: Tab) => `${window.location.pathname}?tab=${t.id}&screen=${t.screen}&c=${t.companyId}&b=${t.branchId}&f=${t.fyId}`;
  const chip = "flex h-8 shrink-0 items-center gap-2 rounded-t-md border px-3 text-[12.5px]";
  const card = "rounded-xl border border-slate-200 bg-white";

  return (
    <div className="h-full flex flex-col">
      <Header companies={ctx.companies} companyId={context.companyId} branchId={context.branchId} fyId={context.fyId} userName={ctx.user.name} isOwner={!!ctx.user.isOwner} calendar={calendar}
        onToggleSidebar={() => window.namoShell!.toggleSidebar()} onCompany={goCompany} onBranch={(branchId) => change({ branchId })} onFy={(fyId) => change({ fyId })}
        onCalendar={(c) => { setCalendar(c); localStorage.setItem("cal", c); }} />
      <div className="app-body flex-1 min-h-0 flex">
        <Sidebar collapsed={collapsed} active={tab?.screen ?? ""} onToggle={() => window.namoShell!.toggleSidebar()} onNavigate={(id) => open(id)}
          onNotify={(text) => void dlg.info(text, { title: "Not available yet" })} />
        <main className="flex min-w-0 min-h-0 flex-1 flex-col">
          <div className="lg-scroll flex shrink-0 items-end gap-1 overflow-x-auto border-b border-slate-300 bg-canvas px-2 pt-1.5">
            <button type="button" className="mb-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full border border-slate-300 bg-white text-blue-700 hover:bg-blue-50" title="Refresh this tab (F5)" aria-label="Refresh this tab (F5)" onClick={() => void reload()}><RotateCw size={14} /></button>
            <button type="button" className={`flex h-10 shrink-0 items-center gap-2 rounded-t-xl border-2 border-b-[5px] px-5 font-home text-[14px] font-bold ${homeTabColor(!tab)}`} onClick={() => activate("home")}><HomeDoor /> Home</button>
            {ws.tabs.map((t) => (
              <span key={t.id} className={`${chip} ${tabColor(sectionName(t.screen), t.id === tab?.id)} ${t.id === tab?.id ? "border-b-[3px] font-semibold" : "border-b-0 text-slate-700"}`} title={where(t)}>
                <button type="button" className="max-w-[180px] truncate" onClick={() => activate(t.id)}>{label(t.screen)}</button>
                {isDirty(t.id) && <span className="h-2 w-2 rounded-full bg-red-600" title="Unsaved entry" />}
                <button type="button" aria-label={`Close ${label(t.screen)}`} onClick={() => void close(t.id)}><X size={12} /></button>
              </span>
            ))}
            <button type="button" className="mb-0.5 grid h-7 w-7 shrink-0 place-items-center" title="New tab of the last opened screen" aria-label="New tab of the last opened screen" onClick={addAnother}><Plus size={16} /></button>
          </div>
          {!tab && (
            <div className="lg-scroll min-h-0 flex-1 overflow-auto bg-canvas p-5 font-home text-ink">
              <div className="mx-auto flex max-w-[760px] flex-col gap-4 py-6">
                <h1 className="text-[28px] font-bold">What do you want to do?</h1>
                <button type="button" className="flex items-center gap-3 rounded-xl border-2 border-cobalt-600 bg-white px-5 py-4 text-left text-slate-600 hover:bg-cobalt-50" onClick={() => setPalette(true)}>
                  <Search size={21} className="text-cobalt-600" aria-hidden="true" />
                  <span className="flex-1">Search screens, ledgers, bills…</span>
                  <span className="kbd">Ctrl+K</span>
                </button>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                  {QUICK.map((s) => (
                    <button type="button" key={s} className={`${card} flex flex-col items-center gap-2.5 px-2 py-4 text-center text-[13px] font-semibold hover:border-cobalt-600`} onClick={() => open(s)}>
                      {tile(s)}{label(s)}
                    </button>
                  ))}
                </div>
                <h2 className="mt-3 font-semibold text-slate-600">Continue working</h2>
                <div className={`${card} divide-y divide-slate-200 overflow-hidden`}>
                  {!ws.tabs.length && <p className="px-5 py-4 text-[13px] text-slate-500">Nothing open yet. Pick an entry above or press Ctrl+K.</p>}
                  {ws.tabs.map((t) => (
                    <button type="button" key={t.id} className="flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-cobalt-50" onClick={() => activate(t.id)}>
                      {tile(t.screen)}
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold">{label(t.screen)}</span>
                        <span className="block text-[12px] text-slate-500">{where(t)}</span>
                      </span>
                      {isDirty(t.id) && <span className="text-[13px] text-red-700">Unsaved</span>}
                    </button>
                  ))}
                </div>
                <h2 className="mt-3 font-semibold text-slate-600">Workspaces</h2>
                <div className={`${card} p-3`}>
                  {state.workspaces.map((w) => (
                    <div key={w.id} className="flex items-center gap-2 py-1 text-[13px]">
                      <button type="button" className={`flex-1 rounded px-2 py-1 text-left hover:bg-cobalt-50 ${w.id === ws.id ? "bg-cobalt-50 font-semibold" : ""}`} onClick={() => setState((s) => ({ ...s, current: w.id }))}>
                        {w.name} <span className="text-slate-500">· {ctx.companies.find((c) => c.id === w.companyId)?.name} · {w.tabs.length} tab(s)</span>
                      </button>
                      {w.id !== ws.id && <button type="button" aria-label={`Delete ${w.name}`} onClick={() => void removeWorkspace(w)}><Trash2 size={14} /></button>}
                    </div>
                  ))}
                  <div className="mt-2 flex gap-2">
                    <input className="fld flex-1" aria-label="New workspace name" placeholder="New workspace name, e.g. Month end" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") addWorkspace(); }} />
                    <button type="button" className="btn" onClick={addWorkspace}>Create</button>
                  </div>
                </div>
              </div>
            </div>
          )}
          {/* Visited tabs stay mounted and only hide, so typed values, filters and scroll survive a switch. */}
          {state.workspaces.flatMap((w) => w.tabs).filter((t) => visited.current.has(t.id)).map((t) => (
            <iframe key={`${t.id}:${reloads[t.id] ?? 0}`} title={label(t.screen)} src={src(t)} ref={(el) => { if (el) frames.current.set(t.id, el); }}
              className="min-h-0 w-full flex-1 border-0" style={{ display: t.id === tab?.id ? "block" : "none" }} />
          ))}
        </main>
      </div>
      <LedgerJobWatcher companyId={context.companyId} userId={ctx.user.id} />
      {palette && <CommandPalette items={PALETTE_ITEMS} companyId={context.companyId} onSelect={select} onClose={() => setPalette(false)} />}
    </div>
  );
}
