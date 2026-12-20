import { useEffect, useMemo, useRef, useState } from "react";

export type PaletteItem = { id: string; label: string; section: string; alias?: string };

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

interface Props {
  items: PaletteItem[];
  onSelect: (id: string) => void;
  onClose: () => void;
}

export function CommandPalette({ items, onSelect, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  const results = useMemo(() => {
    if (!query.trim()) {
      const recent = readRecent().map((id) => items.find((i) => i.id === id)).filter((i): i is PaletteItem => !!i);
      const recentIds = new Set(recent.map((i) => i.id));
      return [...recent, ...items.filter((i) => !recentIds.has(i.id))].map((item) => ({ item, recent: recentIds.has(item.id) }));
    }
    return items
      .map((item) => ({ item, s: score(item.label, query, item.alias), recent: false }))
      .filter((r): r is typeof r & { s: number } => r.s !== null)
      .sort((a, b) => a.s - b.s || a.item.label.localeCompare(b.item.label));
  }, [items, query]);

  useEffect(() => { setIndex(0); }, [query]);
  useEffect(() => { listRef.current?.children[index]?.scrollIntoView({ block: "nearest" }); }, [index]);

  const choose = (id: string) => { pushRecent(id); onClose(); onSelect(id); };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setIndex((i) => Math.min(i + 1, results.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setIndex((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); const r = results[index]; if (r) choose(r.item.id); }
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
          placeholder="Type a screen name…  e.g. purchase bill"
          className="w-full px-3 py-2 text-[13px] border-b border-rule outline-none bg-white"
        />
        <ul ref={listRef} className="max-h-[50vh] overflow-y-auto text-[13px]">
          {results.map(({ item, recent }, i) => (
            <li
              key={item.id}
              className={`flex justify-between px-3 py-1.5 cursor-pointer ${i === index ? "bg-navy text-white" : "hover:bg-slate-100"}`}
              onMouseMove={() => setIndex(i)} onClick={() => choose(item.id)}
            >
              <span>{item.label}</span>
              <span className={`text-[11px] ${i === index ? "opacity-80" : "text-slate-500"}`}>{item.alias && <span className="kbd mr-2">{item.alias}</span>}{recent ? "Recent" : item.section}</span>
            </li>
          ))}
          {!results.length && <li className="px-3 py-3 text-slate-500">No matching screen.</li>}
        </ul>
      </div>
    </div>
  );
}
