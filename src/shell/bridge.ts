// Each tab is this same app in a same-origin frame (?tab=<id>), so its keyboard shortcuts, focus and element ids stay its own.
export interface TabIntent {
  openReq?: { screen: string; docId: number; n: number };
  masterOpenReq?: { screen: string; recordId: number; n: number };
  reportIntent?: { screenId: string; preset: any; n: number };
  fromChallan?: { id: number; n: number };
  salesFromChallan?: { id: number; n: number };
  returnFromInvoice?: { id: number; n: number };
}
export interface ShellApi {
  open: (screen: string, intent?: TabIntent) => void;
  intent: (tabId: string) => TabIntent | undefined;
  companyCreated: (id: number, screen: string) => void;
  contextChanged: () => void;
  toggleSidebar: () => void;
  /** reload the data of the tab in view (F5) */
  reload: () => void;
}
declare global {
  interface Window { namoShell?: ShellApi; namoDirty?: () => boolean; namoReload?: () => void; namoRefresh?: () => void }
}

const params = new URLSearchParams(window.location.search);
export const TAB = params.get("tab")
  ? { id: params.get("tab")!, screen: params.get("screen")!, companyId: Number(params.get("c")), branchId: Number(params.get("b")), fyId: Number(params.get("f")) }
  : null;
export const shell = () => window.parent.namoShell!;

/** F5 alone refreshes the current tab; Ctrl+R / Ctrl+F5 still reload the whole app. */
export const isRefreshKey = (e: KeyboardEvent) => e.key === "F5" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
// inside a tab's frame the key never reaches the outer window, so it is passed on from here
if (TAB) window.addEventListener("keydown", (e) => {
  if (!isRefreshKey(e)) return;
  e.preventDefault();
  if (!e.repeat) shell().reload();
}, true);

export const draftPrefix = (tabId: string) => `namo-draft:${tabId}:`;
export const draftKeys = (tabId: string) => Object.keys(localStorage).filter((k) => k.startsWith(draftPrefix(tabId)));
