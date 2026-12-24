import { useEffect, useRef } from "react";

// A screen says how to refresh itself, so the Refresh icon (F5) keeps its filters. A screen that says nothing is opened afresh.
export function useScreenRefresh(refresh: () => unknown, enabled = true) {
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    if (!enabled) return;
    const run = () => { void latest.current(); };
    window.namoRefresh = run;
    return () => { if (window.namoRefresh === run) window.namoRefresh = undefined; };
  }, [enabled]);
}
