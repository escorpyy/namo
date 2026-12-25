// TEMP-PERF: temporary load-speed logger. To remove: delete logger.jsx + logger.d.ts, then search "TEMP-PERF".
// Turn off without removing: localStorage.setItem("namo-perf", "0") and reload.
const enabled = () => {
  try { return localStorage.getItem("namo-perf") !== "0"; } catch { return true; }
};

// Each tab is an iframe running its own copy of the app, so every line says which frame it came from.
const params = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);
const frame = params.get("tab") ? `tab:${params.get("screen")}` : "shell";

const QUIET_MS = 300; // no new request for this long = first load finished
let pending = 0;
let requests = 0;
let failed = 0;
let lastEnd = 0;
let timer;
let done = false;

// Times are milliseconds since this frame started loading.
export function perfMark(label, extra = "") {
  if (enabled()) console.log(`[perf][${frame}] ${label} @${Math.round(performance.now())}ms ${extra}`);
}

export function perfRequest(method, url) {
  const started = performance.now();
  pending++;
  requests++;
  clearTimeout(timer);

  // Call once, after the body has been read and parsed.
  return (res, chars = 0) => {
    pending--;
    lastEnd = performance.now();
    if (!res?.ok) failed++;
    if (enabled()) {
      const server = res?.headers.get("Server-Timing")?.match(/dur=([\d.]+)/)?.[1];
      console.log(
        `[perf][${frame}] ${method} ${url} ${res?.status ?? "NETWORK-ERROR"} ` +
        `total=${Math.round(lastEnd - started)}ms server=${server ? Math.round(Number(server)) + "ms" : "-"} ` +
        `size=${(chars / 1024).toFixed(1)}k chars`,
      );
    }
    if (!done && pending === 0) timer = setTimeout(perfSummary, QUIET_MS);
  };
}

function perfSummary() {
  done = true;
  if (!enabled()) return;
  const nav = performance.getEntriesByType("navigation")[0];
  const scripts = performance.getEntriesByType("resource").filter((r) => r.initiatorType === "script");
  const transferred = scripts.reduce((sum, r) => sum + r.transferSize, 0);
  // lastEnd, not "now": the quiet wait must not count towards the load time.
  console.log(
    `[perf][${frame}] READY dataLoaded=${Math.round(lastEnd)}ms ` +
    `domReady=${Math.round(nav?.domContentLoadedEventEnd ?? 0)}ms ` +
    `scripts=${scripts.length} (${Math.round(transferred / 1024)}KB over network) ` +
    `requests=${requests} failed=${failed}`,
  );
}
