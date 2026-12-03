// Drag-to-resize for every text box and side panel. There is no visible handle: the cursor changes at the edge.
// Drag to resize, double-click the edge to reset. Widths are remembered in this browser.

const STORE = "namo.sizes.v1";
const EDGE = 6;
const FIELDS = 'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="button"]):not([type="submit"]):not([type="file"]):not([type="hidden"]):not([type="color"]), select, textarea';
// Rails already have their own resize handle; floating (portal) peeks are not docked sidebars.
// The statement template list is a grid column, so an element width would not resize it.
const PANELS = 'aside:not([data-rail]):not([data-ledger-peek]):not([aria-label="Template list"])';
const FOLDED = ["w-[52px]", "w-10", "w-11"];
// Inside a grid row or table cell a box may shrink but not spill over its neighbour.
const CELLS = "td, .xl-row, .lg-grid";

type Target = { el: HTMLElement; key: string; panel: boolean; fromLeft: boolean };

function read(): Record<string, number> {
  try { return JSON.parse(localStorage.getItem(STORE) ?? "{}") ?? {}; } catch { return {}; }
}
let sizes: Record<string, number> = {};
const save = () => { try { localStorage.setItem(STORE, JSON.stringify(sizes)); } catch { /* sizes last for this visit */ } };

const isPanel = (el: Element) => el.matches(PANELS);

/** A stable name for an element: what it is labelled, plus its position among others with the same label. */
export function sizeKey(el: Element): string {
  const nameOf = (e: Element) =>
    e.getAttribute("data-zone") || e.getAttribute("aria-label") || e.getAttribute("name") ||
    (e as HTMLInputElement).labels?.[0]?.textContent?.trim() || e.getAttribute("placeholder") || e.tagName.toLowerCase();
  const kind = isPanel(el) ? "panel" : "field";
  const name = nameOf(el);
  if (kind === "panel") return `panel:${name}`;
  const screen = document.querySelector("[data-sb][aria-current=page]")?.textContent ?? document.querySelector("h1")?.textContent ?? "";
  const peers = Array.from(document.querySelectorAll(FIELDS)).filter((e) => nameOf(e) === name);
  return `field:${screen}:${name}:${peers.indexOf(el)}`;
}

function setWidth(el: HTMLElement, width: number | undefined) {
  const value = width === undefined ? "" : `${width}px`;
  if (el.style.width === value) return;
  el.style.width = value;
  el.style.minWidth = value;
  el.style.maxWidth = value;
  el.style.flexShrink = width === undefined ? "" : "0";
  el.style.transition = width === undefined ? "" : "none";
}

function apply() {
  document.querySelectorAll<HTMLElement>(`${PANELS}, ${FIELDS}`).forEach((el) => {
    const folded = isPanel(el) && FOLDED.some((c) => el.classList.contains(c));
    setWidth(el, folded ? undefined : sizes[sizeKey(el)]);
  });
}

/** The resizable element whose edge is under the pointer, if any. */
function hit(e: MouseEvent): Target | null {
  if (!(e.target instanceof Element)) return null;
  const field = e.target.closest<HTMLElement>(FIELDS);
  const el = field ?? e.target.closest<HTMLElement>(PANELS);
  if (!el) return null;
  const panel = !field;
  if (panel && FOLDED.some((c) => el.classList.contains(c))) return null;
  const box = el.getBoundingClientRect();
  // A panel docked on the right is dragged by its left edge; everything else by its right edge.
  const fromLeft = panel && box.left + box.width / 2 > window.innerWidth / 2;
  const distance = fromLeft ? e.clientX - box.left : box.right - e.clientX;
  return distance >= 0 && distance <= EDGE ? { el, key: sizeKey(el), panel, fromLeft } : null;
}

export function installDragResize() {
  sizes = read();
  let drag: (Target & { x: number; width: number }) | null = null;
  let hovered: HTMLElement | null = null;

  const cursor = (el: HTMLElement | null) => {
    if (hovered && hovered !== el) hovered.style.cursor = "";
    if (el) el.style.cursor = "col-resize";
    hovered = el;
  };

  // Releasing after an edge press still fires a click; it must not open the menu item or row under the edge.
  let swallowClick = false;
  document.addEventListener("click", (e) => {
    if (!swallowClick) return;
    swallowClick = false;
    e.preventDefault();
    e.stopPropagation();
  }, true);

  document.addEventListener("pointerdown", (e) => {
    swallowClick = false;
    const t = e.button === 0 ? hit(e) : null;
    if (!t) return;
    e.preventDefault();
    e.stopPropagation();
    swallowClick = true;
    drag = { ...t, x: e.clientX, width: t.el.getBoundingClientRect().width };
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
  }, true);

  document.addEventListener("pointermove", (e) => {
    if (!drag) { cursor(hit(e)?.el ?? null); return; }
    if (e.clientX === drag.x && sizes[drag.key] === undefined) return;
    const delta = (e.clientX - drag.x) * (drag.fromLeft ? -1 : 1);
    const cell = drag.panel ? null : drag.el.closest(CELLS) && drag.el.parentElement;
    const min = drag.panel ? 180 : 48;
    const max = drag.panel ? Math.round(window.innerWidth * 0.45) : cell ? cell.clientWidth : window.innerWidth - 80;
    sizes[drag.key] = Math.round(Math.max(min, Math.min(max, drag.width + delta)));
    setWidth(drag.el, sizes[drag.key]);
  }, true);

  const end = () => {
    if (!drag) return;
    drag = null;
    document.body.style.userSelect = "";
    document.body.style.cursor = "";
    save();
  };
  document.addEventListener("pointerup", end, true);
  document.addEventListener("pointercancel", end, true);

  document.addEventListener("dblclick", (e) => {
    const t = hit(e);
    if (!t) return;
    e.preventDefault();
    delete sizes[t.key];
    setWidth(t.el, undefined);
    save();
  }, true);

  // Screens mount, switch and fold panels at any time, so re-apply saved sizes after each change.
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; apply(); });
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
  apply();
}
