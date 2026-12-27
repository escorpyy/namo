// Tabs are tinted by their sidebar module, so tabs of one module share a colour. The cobalt theme is locked to HOME: no module may use blue, cobalt, indigo or sky.
// [idle, active] class pairs, written out in full so Tailwind keeps them.
const COLORS: Record<string, [string, string]> = {
  "Master": ["bg-green-100 border-green-200", "bg-green-200 border-green-600"],
  "Transactions": ["bg-violet-100 border-violet-200", "bg-violet-200 border-violet-600"],
  "Cheque Management": ["bg-rose-100 border-rose-200", "bg-rose-200 border-rose-600"],
  "Inventory": ["bg-teal-100 border-teal-200", "bg-teal-200 border-teal-600"],
  "Reports": ["bg-pink-100 border-pink-200", "bg-pink-200 border-pink-600"],
  "Inventory Reports": ["bg-orange-100 border-orange-200", "bg-orange-200 border-orange-600"],
  "FS — Financial Statements": ["bg-amber-100 border-amber-200", "bg-amber-200 border-amber-600"],
  "NFRS Reporting": ["bg-cyan-100 border-cyan-200", "bg-cyan-200 border-cyan-600"],
  "Setup": ["bg-lime-100 border-lime-200", "bg-lime-200 border-lime-600"],
};
const OTHER: [string, string] = ["bg-slate-200 border-slate-300", "bg-slate-300 border-slate-600"];

/** `section` is the screen's sidebar module, possibly "Module / Subsection" */
export const tabColor = (section: string | undefined, active: boolean): string =>
  (COLORS[section?.split(" / ")[0] ?? ""] ?? OTHER)[active ? 1 : 0];

/** HOME's own theme (text and icon inherit the same colour). Only the HOME tab may use it; tests/tabColors.test.ts enforces that. */
export const homeTabColor = (active: boolean): string =>
  active ? "border-cobalt-600 bg-cobalt-50 text-cobalt-600" : "border-cobalt-600 border-b-2 bg-white text-cobalt-600 hover:bg-cobalt-50";
