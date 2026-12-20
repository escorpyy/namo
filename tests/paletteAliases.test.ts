import { describe, expect, it } from "vitest";
import { PALETTE_ALIASES } from "../src/lib/paletteAliases";
import { READY_SCREEN_OPTIONS } from "../src/components/Sidebar";

describe("palette aliases", () => {
  const entries = Object.entries(PALETTE_ALIASES);
  it("are unique, lowercase letters, 2 for transactions, 3 ending in m for masters, and r-prefixed for reports", () => {
    expect(new Set(entries.map(([, a]) => a)).size).toBe(entries.length);
    for (const [id, alias] of entries) {
      const section = READY_SCREEN_OPTIONS.find((s) => s.id === id)?.section;
      const isReport = section === "Reports" || section === "Inventory Reports" || section === "FS — Financial Statements" || section === "NFRS Reporting / SMEs";
      expect(alias, id).toMatch(section === "Transactions" ? /^[a-z]{2}$/ : isReport ? /^r[a-z]+$/ : /^[a-z]{2}m$/);
    }
  });
  it("point at screens that exist, and every Transactions, Master, and report screen has one", () => {
    const ids = new Set(READY_SCREEN_OPTIONS.map((s) => s.id));
    for (const [id] of entries) expect(ids.has(id), id).toBe(true);
    for (const s of READY_SCREEN_OPTIONS.filter((x) => x.section === "Transactions" || x.section === "Master")) expect(PALETTE_ALIASES[s.id], s.id).toBeTruthy();
    for (const s of READY_SCREEN_OPTIONS.filter((x) => x.section === "Reports" || x.section === "Inventory Reports" || x.section === "FS — Financial Statements" || x.section === "NFRS Reporting / SMEs")) expect(PALETTE_ALIASES[s.id], s.id).toBeTruthy();
  });
});
