import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PLookups } from "../src/api";
import { ProductInfoPanel } from "../src/components/purchase/ProductInfo";
import { FactoryCosts } from "../src/screens/inventory/FactoryCosts";

const lookups = {
  vendors: [],
  locations: [{ id: 1, code: "MAIN", name: "Main store", isActive: true }, { id: 2, code: "FLOOR", name: "Shop floor", isActive: true }],
  products: [{ id: 10, code: "MED", description: "Medicine", type: "STOCK", isActive: true, baseUnitId: 1, tracksBatch: true, tracksExpiry: true, defaultLocationId: null, purchaseRate: null, alternateUnits: [] }],
} as unknown as PLookups;
const text = (html: string) => html.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ");

describe("inventory reuse of purchase entry patterns", () => {
  it("scopes on-hand and selected batch quantity to the stock entry header location", () => {
    const html = renderToStaticMarkup(createElement(ProductInfoPanel, {
      lookups,
      productId: "10",
      calendar: "AD",
      info: {
        stock: [
          { productId: 10, code: "MED", description: "Medicine", locationId: 1, batchNo: "B1", expiryDate: "2026-12-01", qty: "5" },
          { productId: 10, code: "MED", description: "Medicine", locationId: 1, batchNo: "B2", expiryDate: "2026-10-01", qty: "7" },
          { productId: 10, code: "MED", description: "Medicine", locationId: 2, batchNo: "B1", expiryDate: "2026-12-01", qty: "11" },
        ],
        history: [],
        error: "",
      } as any,
      stockScope: { locationId: 1, batchNo: "B1" },
    }));
    const rendered = text(html);
    expect(rendered).toContain("At Main store12");
    expect(rendered).toContain("Batch B15");
    expect(rendered).toContain("B2 · exp 2026-10-01");
    expect(rendered).not.toContain("11");
  });

  it("labels draft unit cost as an estimate and confirmed receipts with the server cost", () => {
    const base = { rows: [], ledgers: [], bills: [], onChange: () => {}, readOnly: true, materials: 100, qty: 10 };
    const draft = text(renderToStaticMarkup(createElement(FactoryCosts, { ...base, unitCost: null })));
    expect(draft).toContain("Materials (net of returns)");
    expect(draft).toContain("(estimate)");
    expect(draft).toContain("10.00");
    const confirmed = text(renderToStaticMarkup(createElement(FactoryCosts, { ...base, unitCost: 12.3456, confirmed: true })));
    expect(confirmed).toContain("(confirmed)");
    expect(confirmed).toContain("12.3456");
  });
});
