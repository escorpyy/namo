import { useEffect, useRef, type MutableRefObject } from "react";
import { draftPrefix, TAB } from "./bridge";

// Keeps unsaved NEW vouchers in this browser. It only stores what was typed: nothing is posted, numbered or moved in stock.
type Snap = { mode: string; form: unknown };

export function useDraftAutosave<S extends Snap>(o: {
  ready: boolean;
  tabs: { id: number; dirty: boolean }[];
  snapOf: (id: number) => MutableRefObject<S | null>;
  reopen: (snapshot: S) => void;
}) {
  const latest = useRef(o);
  latest.current = o;
  const restored = useRef(false);
  useEffect(() => {
    if (!o.ready || !TAB) return;
    const key = draftPrefix(TAB.id) + TAB.screen;
    if (!restored.current) {
      restored.current = true;
      try { (JSON.parse(localStorage.getItem(key) ?? "[]") as S[]).forEach((s) => latest.current.reopen(s)); }
      catch { /* an unreadable draft is left out; the screen still opens */ }
    }
    let first = true; // the reopened tabs are not rendered yet on the first tick
    const timer = window.setInterval(() => {
      if (first) { first = false; return; }
      const drafts = latest.current.tabs.filter((t) => t.dirty).map((t) => latest.current.snapOf(t.id).current).filter((s) => s?.mode === "new");
      try {
        if (drafts.length) localStorage.setItem(key, JSON.stringify(drafts));
        else localStorage.removeItem(key);
      } catch { /* storage full or blocked: the entry stays in memory */ }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [o.ready]);
}
