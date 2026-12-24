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
}
declare global {
  interface Window { namoShell?: ShellApi; namoDirty?: () => boolean; namoReload?: () => void }
}

const params = new URLSearchParams(window.location.search);
export const TAB = params.get("tab")
  ? { id: params.get("tab")!, screen: params.get("screen")!, companyId: Number(params.get("c")), branchId: Number(params.get("b")), fyId: Number(params.get("f")) }
  : null;
export const shell = () => window.parent.namoShell!;

export const draftPrefix = (tabId: string) => `namo-draft:${tabId}:`;
export const draftKeys = (tabId: string) => Object.keys(localStorage).filter((k) => k.startsWith(draftPrefix(tabId)));
