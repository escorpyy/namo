// Tabs are tinted by their sidebar module, so tabs of one module share a colour. Blue is kept for HOME.
// [idle, active] class pairs, written out in full so Tailwind keeps them.
const COLORS: Record<string, [string, string]> = {
  "Master": ["bg-green-100 border-green-200", "bg-green-200 border-green-600"],
  "Transactions": ["bg-violet-100 border-violet-200", "bg-violet-200 border-violet-600"],
  "Inventory": ["bg-teal-100 border-teal-200", "bg-teal-200 border-teal-600"],
  "Reports": ["bg-pink-100 border-pink-200", "bg-pink-200 border-pink-600"],
  "Inventory Reports": ["bg-orange-100 border-orange-200", "bg-orange-200 border-orange-600"],
  "FS — Financial Statements": ["bg-indigo-100 border-indigo-200", "bg-indigo-200 border-indigo-600"],
  "NFRS Reporting": ["bg-cyan-100 border-cyan-200", "bg-cyan-200 border-cyan-600"],
  "Setup": ["bg-lime-100 border-lime-200", "bg-lime-200 border-lime-600"],
};
const OTHER: [string, string] = ["bg-slate-200 border-slate-300", "bg-slate-300 border-slate-600"];

/** `section` is the screen's sidebar module, possibly "Module / Subsection" */
export const tabColor = (section: string | undefined, active: boolean): string =>
  (COLORS[section?.split(" / ")[0] ?? ""] ?? OTHER)[active ? 1 : 0];
