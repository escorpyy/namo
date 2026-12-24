import { describe, expect, it } from "vitest";
import { homeTabColor, tabColor } from "../src/shell/tabColors";

const MODULES = ["Master", "Transactions", "Inventory", "Reports", "Inventory Reports", "FS — Financial Statements", "NFRS Reporting", "Setup", undefined];

describe("HOME theme lock", () => {
  it("no module tab uses HOME's colour family", () => {
    for (const m of MODULES) for (const active of [true, false]) expect(tabColor(m, active)).not.toMatch(/blue|cobalt|indigo|sky/);
  });
  it("HOME stays cobalt", () => {
    expect(homeTabColor(true)).toContain("text-cobalt-600");
    expect(homeTabColor(false)).toContain("text-cobalt-600");
  });
});
