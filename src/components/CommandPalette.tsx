import { useEffect, useMemo, useRef, useState } from "react";
import { masterApi } from "../api";
import { recordTitle, type Row } from "../lib/form";
import { MASTERS, type MasterDef } from "../../shared/masters";

export type ReportPreset = { kind: "day-book-today" } | { kind: "ledger"; ledgerId: number };
export type PaletteItem = { id: string; label: string; section: string; alias?: string; screenId?: string; recordId?: number; reportPreset?: ReportPreset };

const RECENT_KEY = "palette-recent";
const MAX_RECENT = 5;

const readRecent = (): string[] => {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
  } catch { return []; }
};

const pushRecent = (id: string) => {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...readRecent().filter((x) => x !== id)].slice(0, MAX_RECENT))); } catch { /* storage unavailable */ }
};

// Lower is better; null = no match. An alias typed exactly (or as a prefix) beats any name match. Every word typed must match: as a substring (best) or as letters in order ("pbill" -> Purchase Bill).
export function score(label: string, query: string, alias?: string): number | null {
  const q = query.trim().toLowerCase();
  if (alias && q === alias) return -1; // exact alias: always first
  if (alias && q.length > 0 && alias.startsWith(q) && !q.includes(" ")) return 0.5;
  const text = label.toLowerCase();
  let total = 0;
  for (const word of query.toLowerCase().split(/\s+/).filter(Boolean)) {
    const at = text.indexOf(word);
    if (at >= 0) { total += at === 0 || text[at - 1] === " " ? 0 : 2; continue; }
    let from = 0;
    for (const ch of word) {
      from = text.indexOf(ch, from);
      if (from < 0) return null;
      from += 1;
    }
    total += 10;
  }
  return total;
}

export const extensionQuery = (query: string, items: PaletteItem[]) => {
  const match = /^([a-z0-9]+)-(.+)$/.exec(query.trim().toLowerCase());
  if (!match) return null;
  const item = items.find((candidate) => candidate.alias === match[1]);
  const text = match[2].trim();
  return item && text ? { item, text } : null;
};

export const matchesMasterRecord = (row: Row, text: string) => {
  const q = text.trim().toLowerCase();
  return !!q && Object.values(row).some((value) => (typeof value === "string" || typeof value === "number") && String(value).toLowerCase().includes(q));
};

const recordScore = (def: MasterDef, row: Row, text: string) => {
  const q = text.trim().toLowerCase();
  const fields = [...new Set(["code", ...def.labelFields])];
  const values = fields.map((field) => String(row[field] ?? "").toLowerCase());
  const exact = values.findIndex((value) => value === q);
  if (exact >= 0) return exact;
  const prefix = values.findIndex((value) => value.startsWith(q));
  if (prefix >= 0) return 10 + prefix;
  const contains = values.findIndex((value) => value.includes(q));
  if (contains >= 0) return 20 + contains;
  return 100;
};

interface Props {
  items: PaletteItem[];
  companyId: number;
  onSelect: (item: PaletteItem) => void;
  onClose: () => void;
}

export function CommandPalette({ items, companyId, onSelect, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const [recordItems, setRecordItems] = useState<PaletteItem[]>([]);
  const [recordLoading, setRecordLoading] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  const recordCache = useRef(new Map<string, Promise<Row[]>>());
  const extension = useMemo(() => extensionQuery(query, items), [items, query]);

  useEffect(() => {
    if (!extension) { setRecordItems([]); setRecordLoading(false); return; }
    if (extension.item.alias === "rdb") {
      setRecordItems(extension.text === "today" ? [{ id: "rdb-today", label: "Day Book — Today", section: "Report", screenId: "rpt-day-book", reportPreset: { kind: "day-book-today" } }] : []);
      setRecordLoading(false);
      return;
    }
    if (extension.item.alias !== "rgl") {
      const def = MASTERS[extension.item.id];
      if (!def) { setRecordItems([]); setRecordLoading(false); return; }
      let live = true;
      setRecordItems([]);
      setRecordLoading(true);
      const timer = window.setTimeout(() => {
        const cacheKey = `${companyId}:${def.key}`;
        let request = recordCache.current.get(cacheKey);
        if (!request) {
          request = masterApi(def.key).list(companyId);
          recordCache.current.set(cacheKey, request);
          request.catch(() => recordCache.current.delete(cacheKey));
        }
        request.then((rows) => {
          if (!live) return;
          setRecordItems(rows
            .filter((row) => matchesMasterRecord(row, extension.text))
            .sort((a, b) => recordScore(def, a, extension.text) - recordScore(def, b, extension.text) || recordTitle(def, a).localeCompare(recordTitle(def, b)))
            .map((row) => ({
              id: `${def.key}:${row.id}`, label: `${recordTitle(def, row)} — ${extension.item.label}`, section: "Record", screenId: def.key, recordId: row.id,
            })));
          setRecordLoading(false);
        }).catch(() => { if (live) { setRecordItems([]); setRecordLoading(false); } });
      }, 120);
      return () => { live = false; window.clearTimeout(timer); };
    }
    const def = MASTERS["general-ledger"];
    if (!def) { setRecordItems([]); return; }
    let live = true;
    setRecordItems([]);
    setRecordLoading(true);
    const timer = window.setTimeout(() => {
      const cacheKey = `${companyId}:${def.key}`;
      let request = recordCache.current.get(cacheKey);
      if (!request) {
        request = masterApi(def.key).list(companyId);
        recordCache.current.set(cacheKey, request);
        request.catch(() => recordCache.current.delete(cacheKey));
      }
      request.then((rows) => {
        if (!live) return;
        setRecordItems(rows
          .filter((row) => matchesMasterRecord(row, extension.text))
          .sort((a, b) => recordScore(def, a, extension.text) - recordScore(def, b, extension.text) || recordTitle(def, a).localeCompare(recordTitle(def, b)))
            .map((row) => ({
              id: `rgl:${row.id}`, label: `${recordTitle(def, row)} — Ledger Report`, section: "Report", screenId: "fs-ledgers", reportPreset: { kind: "ledger", ledgerId: row.id },
            })));
        setRecordLoading(false);
      }).catch(() => { if (live) { setRecordItems([]); setRecordLoading(false); } });
    }, 120);
    return () => { live = false; window.clearTimeout(timer); };
  }, [companyId, extension]);

  const results = useMemo(() => {
    if (extension) return recordItems.map((item) => ({ item, recent: false }));
    if (!query.trim()) {
      const recent = readRecent().map((id) => items.find((i) => i.id === id)).filter((i): i is PaletteItem => !!i);
      const recentIds = new Set(recent.map((i) => i.id));
      return [...recent, ...items.filter((i) => !recentIds.has(i.id))].map((item) => ({ item, recent: recentIds.has(item.id) }));
    }
    return items
      .map((item) => ({ item, s: score(item.label, query, item.alias), recent: false }))
      .filter((r): r is typeof r & { s: number } => r.s !== null)
      .sort((a, b) => a.s - b.s || a.item.label.localeCompare(b.item.label));
  }, [extension, items, query, recordItems]);

  useEffect(() => { setIndex(0); }, [query]);
  useEffect(() => { listRef.current?.children[index]?.scrollIntoView({ block: "nearest" }); }, [index]);

  const choose = (item: PaletteItem) => { pushRecent(item.screenId ?? item.id); onClose(); onSelect(item); };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setIndex((i) => Math.min(i + 1, results.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setIndex((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); const r = results[index]; if (r) choose(r.item); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 pt-[12vh]" onClick={onClose}>
      <div
        role="dialog" aria-modal="true" aria-label="Command palette"
        className="w-[520px] max-w-[92vw] bg-paper border border-slate-500 shadow-lg"
        onClick={(e) => e.stopPropagation()} onKeyDown={onKeyDown}
      >
        <div className="bg-navy text-white px-3 py-1.5 font-semibold flex justify-between">
          <span>Go to screen</span>
          <span className="text-[11px] opacity-80">↑↓ move · Enter open · Esc close</span>
        </div>
        <input
          autoFocus value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder="Type a screen name or shortcut…  e.g. r"
          aria-controls="command-palette-results" aria-activedescendant={results[index] ? `palette-option-${results[index].item.id}` : undefined}
          aria-busy={recordLoading}
          className="w-full px-3 py-2 text-[13px] border-b border-rule outline-none bg-white"
        />
        <ul ref={listRef} id="command-palette-results" role="listbox" className="max-h-[50vh] overflow-y-auto text-[13px]">
          {results.map(({ item, recent }, i) => (
            <li
              key={item.id}
              id={`palette-option-${item.id}`} role="option" aria-selected={i === index}
              className={`flex justify-between px-3 py-1.5 cursor-pointer ${i === index ? "bg-navy text-white" : "hover:bg-slate-100"}`}
              onMouseMove={() => setIndex(i)} onClick={() => choose(item)}
            >
              <span>{item.label}</span>
              <span className={`text-[11px] ${i === index ? "opacity-80" : "text-slate-500"}`}>{item.alias && <span className="kbd mr-2">{item.alias}</span>}{recent ? "Recent" : item.section}</span>
            </li>
          ))}
          {!results.length && <li className="px-3 py-3 text-slate-500">{recordLoading ? "Searching records…" : extension ? `No matching ${extension.item.label.toLowerCase()} record.` : "No matching screen."}</li>}
        </ul>
      </div>
    </div>
  );
}
