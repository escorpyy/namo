import { describe, expect, it } from "vitest";
import { PALETTE_ALIASES } from "../src/lib/paletteAliases";
import { READY_SCREEN_OPTIONS } from "../src/components/Sidebar";

describe("palette aliases", () => {
  const entries = Object.entries(PALETTE_ALIASES);
  it("are unique, lowercase letters, 2 for transactions and 3 ending in m for masters", () => {
    expect(new Set(entries.map(([, a]) => a)).size).toBe(entries.length);
    for (const [id, alias] of entries) {
      const section = READY_SCREEN_OPTIONS.find((s) => s.id === id)?.section;
      expect(alias, id).toMatch(section === "Transactions" ? /^[a-z]{2}$/ : /^[a-z]{2}m$/);
    }
  });
  it("point at screens that exist, and every Transactions and Master screen has one", () => {
    const ids = new Set(READY_SCREEN_OPTIONS.map((s) => s.id));
    for (const [id] of entries) expect(ids.has(id), id).toBe(true);
    for (const s of READY_SCREEN_OPTIONS.filter((x) => x.section === "Transactions" || x.section === "Master")) expect(PALETTE_ALIASES[s.id], s.id).toBeTruthy();
  });
});
