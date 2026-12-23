import { describe, expect, it } from "vitest";
import { adjustmentRows, movementAnalysis } from "../src/lib/stockAnalysis";
import type { StockLedgerRow } from "../src/api";

const row = (productId: number, screen: string | null, qty: string, openQty = "0") =>
  ({ productId, screen, qty, openQty, date: "2026-01-10", docNo: "1", code: "P", product: "P", unit: "PC", group: "G" }) as StockLedgerRow;

describe("stock analysis", () => {
  it("classifies by days of cover and nets returns", () => {
    const out = movementAnalysis([
      row(1, null, "0", "100"), row(1, "sales-invoices", "-90"), row(1, "sales-returns", "10"),
      row(2, null, "0", "100"), row(2, "stock-issue", "-10"),
      row(3, null, "0", "5"), row(3, "stock-transfer", "-5"), row(3, "stock-transfer", "5"),
    ], 30, 30, 90);
    expect(out.map((r) => [r.used, r.closing, r.movement])).toEqual([[80, 20, "FAST"], [10, 90, "SLOW"], [0, 5, "NON_MOVING"]]);
  });
  it("keeps only adjustments and physical counts", () => {
    expect(adjustmentRows([row(1, "stock-adjustment", "1"), row(1, "physical-stock", "-1"), row(1, "stock-issue", "-1")])).toHaveLength(2);
  });
});
