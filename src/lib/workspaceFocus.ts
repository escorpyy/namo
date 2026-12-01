import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";

export type WorkspaceView = "list" | number;

type FocusSnapshot = {
  field?: string;
  nav?: string;
  selectionStart?: number | null;
  selectionEnd?: number | null;
};

const isUsable = (el: HTMLElement) =>
  !("disabled" in el && (el as HTMLInputElement).disabled)
  && el.getAttribute("aria-hidden") !== "true"
  && !el.closest("[aria-hidden='true']")
  && el.getClientRects().length > 0;

function snapshotOf(target: EventTarget | Element | null): FocusSnapshot | null {
  if (!(target instanceof Element)) return null;
  const el = target.closest<HTMLElement>("[data-field], [data-nav]");
  if (!el) return null;

  const field = el.getAttribute("data-field") || undefined;
  const nav = el.getAttribute("data-nav") || undefined;
  if (!field && !nav) return null;

  let selectionStart: number | null | undefined;
  let selectionEnd: number | null | undefined;
  if (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && ["text", "search", "url", "tel", "password"].includes(el.type))) {
    try { selectionStart = el.selectionStart; selectionEnd = el.selectionEnd; } catch { /* Ignore input types without text selection. */ }
  }
  return {
    ...(field ? { field } : { nav }),
    ...(selectionStart !== undefined ? { selectionStart, selectionEnd } : {}),
  };
}

function findBySnapshot(snapshot: FocusSnapshot): HTMLElement | null {
  if (snapshot.field) {
    const el = Array.from(document.querySelectorAll<HTMLElement>("[data-field]"))
      .find((candidate) => candidate.getAttribute("data-field") === snapshot.field);
    if (el && isUsable(el)) return el;
  }
  if (snapshot.nav) {
    const el = Array.from(document.querySelectorAll<HTMLElement>("[data-nav]"))
      .find((candidate) => candidate.getAttribute("data-nav") === snapshot.nav);
    if (el && isUsable(el)) return el;
  }
  return null;
}

function firstUsableField(): HTMLElement | null {
  const fields = Array.from(document.querySelectorAll<HTMLElement>("[data-zone='form'] [data-field], [data-purchase-document] [data-field], [data-assessment-document] [data-field]"));
  return fields.find(isUsable) ?? null;
}

function isInDocumentForm(el: Element | null): boolean {
  return !!el?.closest("[data-zone='form'], [data-purchase-document], [data-assessment-document]");
}

/**
 * Keep the active field (and text selection) for each document tab. Workspaces
 * call `activate` instead of `setActive`; inactive forms are unmounted, so the
 * location is resolved again after the selected document renders.
 */
export function useWorkspaceFocus(active: WorkspaceView, setActive: Dispatch<SetStateAction<WorkspaceView>>) {
  const activeRef = useRef(active);
  activeRef.current = active;
  const previousView = useRef(active);
  const snapshots = useRef(new Map<number, FocusSnapshot>());

  const rememberCurrent = useCallback(() => {
    const id = activeRef.current;
    if (typeof id !== "number") return;
    const snapshot = snapshotOf(document.activeElement);
    if (snapshot) snapshots.current.set(id, snapshot);
  }, []);

  const activate = useCallback((next: WorkspaceView) => {
    rememberCurrent();
    setActive(next);
  }, [rememberCurrent, setActive]);

  const forget = useCallback((id: number) => snapshots.current.delete(id), []);

  // Keep the location current even when the user switches tabs with the mouse.
  useEffect(() => {
    const rememberFocusedControl = (event: Event) => {
      const id = activeRef.current;
      if (typeof id !== "number") return;
      const snapshot = snapshotOf(event.target);
      if (snapshot) snapshots.current.set(id, snapshot);
    };
    document.addEventListener("focusin", rememberFocusedControl);
    document.addEventListener("keyup", rememberFocusedControl);
    document.addEventListener("mouseup", rememberFocusedControl);
    return () => {
      document.removeEventListener("focusin", rememberFocusedControl);
      document.removeEventListener("keyup", rememberFocusedControl);
      document.removeEventListener("mouseup", rememberFocusedControl);
    };
  }, []);

  useEffect(() => {
    const previous = previousView.current;
    previousView.current = active;
    if (active === "list") {
      if (typeof previous !== "number") return;
      let timer = 0;
      timer = window.setTimeout(() => {
        const rows = Array.from(document.querySelectorAll<HTMLElement>("[data-zone='list'] [data-row]"));
        const search = Array.from(document.querySelectorAll<HTMLElement>("[data-zone='list'] input"));
        (rows.find(isUsable) ?? search.find(isUsable))?.focus();
      }, 35);
      return () => window.clearTimeout(timer);
    }
    const remembered = snapshots.current.get(active);
    let tries = 0;
    let timer = 0;
    let cancelled = false;

    const attempt = () => {
      if (cancelled) return;
      const target = remembered ? findBySnapshot(remembered) : null;
      if (target) {
        target.focus();
        if ((target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)
          && typeof remembered?.selectionStart === "number"
          && typeof remembered.selectionEnd === "number") {
          try { target.setSelectionRange(remembered.selectionStart, remembered.selectionEnd); } catch { /* Some input types do not support text selection. */ }
        }
        target.scrollIntoView({ block: "nearest", inline: "nearest" });
        return;
      }
      if (remembered && ++tries < 10) {
        timer = window.setTimeout(attempt, 60);
        return;
      }
      // New tabs already focus themselves in most forms. Only use the generic
      // start-field fallback when the document has not focused a control yet.
      if (!isInDocumentForm(document.activeElement)) {
        const start = firstUsableField();
        if (start) { start.focus(); return; }
      }
      if (++tries < 10) timer = window.setTimeout(attempt, 60);
    };

    timer = window.setTimeout(attempt, 90);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [active]);

  return { activate, rememberCurrent, forget };
}
