import { afterEach, describe, expect, it, vi } from "vitest";
import { readGroupTotalsPlacement, writeGroupTotalsPlacement } from "../src/lib/reportGroupTotals";

describe("report group totals preference", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (name: string) => values.get(name) ?? null,
    setItem: (name: string, value: string) => { values.set(name, value); },
  };

  afterEach(() => {
    values.clear();
    vi.unstubAllGlobals();
  });

  it("defaults to below and ignores corrupt stored values", () => {
    vi.stubGlobal("localStorage", storage);
    expect(readGroupTotalsPlacement(17)).toBe("below");
    values.set("namo.reportGroupTotals.17", "sideways");
    expect(readGroupTotalsPlacement(17)).toBe("below");
  });

  it("persists only valid choices per user", () => {
    vi.stubGlobal("localStorage", storage);
    expect(writeGroupTotalsPlacement(17, "above")).toBe(true);
    expect(readGroupTotalsPlacement(17)).toBe("above");
    expect(readGroupTotalsPlacement(18)).toBe("below");
    expect(writeGroupTotalsPlacement(17, "sideways" as "above")).toBe(false);
    expect(readGroupTotalsPlacement(17)).toBe("above");
  });

  it("falls back safely when browser storage is unavailable", () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("unavailable"); }, setItem: () => { throw new Error("unavailable"); } });
    expect(readGroupTotalsPlacement(17)).toBe("below");
    expect(writeGroupTotalsPlacement(17, "below")).toBe(false);
  });
});
