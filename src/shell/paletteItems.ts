import { READY_SCREEN_OPTIONS } from "../components/Sidebar";
import { PALETTE_ALIASES } from "../lib/paletteAliases";

// Command palette (Ctrl+K): transactions, masters, and report screens. Report aliases all start with `r` so typing `r` is a fast report index.
const REPORT_SECTIONS = new Set([
  "Reports", "Inventory Reports", "FS — Financial Statements", "NFRS Reporting / SMEs",
]);
export const PALETTE_ITEMS = READY_SCREEN_OPTIONS
  .filter((s) => s.section === "Transactions" || s.section === "Master" || REPORT_SECTIONS.has(s.section))
  .map((s) => ({ ...s, alias: PALETTE_ALIASES[s.id] }));
