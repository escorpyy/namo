import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LinesGrid } from "../src/components/purchase/LinesGrid";
import { hasBatch } from "../src/components/purchase/BatchDialog";
import { blankLine, type Product } from "../src/lib/purchaseForm";
import type { PLookups } from "../src/api";

// Purchase bill lines: one "More" column (location, batch, expiry) next to the product, only when needed; the alternate qty / unit columns are always there.

const product: Product = { id: 1, code: "OIL", description: "Oil", type: "STOCK", isActive: true, baseUnitId: 1, tracksBatch: true, tracksExpiry: true, defaultLocationId: null, purchaseRate: "120", alternateUnits: [] };
const lookups = { vendors: [], subLedgers: [], agents: [], locations: [], units: [{ id: 1, code: "LTR", name: "Litre", decimalPlaces: 2 }], products: [product], terms: [], fiscalYears: [] } as unknown as PLookups;
const render = (batchNo: string, kind: "bill" | "challan" = "bill") => renderToStaticMarkup(createElement(LinesGrid, {
  kind, lines: [{ ...blankLine(), productId: "1", qty: "2", rate: "10", batchNo }], onChange: () => {}, lookups, products: new Map([["1", product]]), readOnly: false, errors: {}, calendar: "AD",
  clearError: () => {}, contextKey: "c", onOpenTerms: () => {}, termSummary: () => ({ amount: "0.00", count: 0 }),
}));
const heads = (html: string) => [...html.matchAll(/<span class="(?:xl-rowhead|text-right|text-center|)">([^<]*)<\/span>/g)].map((m) => m[1]).filter(Boolean);

describe("purchase bill lines grid", () => {
  it("puts More between Product and Alt Qty when the product needs it", () => {
    const h = heads(render(""));
    expect(h.indexOf("More")).toBe(h.indexOf("Product") + 1);
    expect(h.indexOf("Alt Qty")).toBe(h.indexOf("More") + 1);
    for (const gone of ["Linked to", "Batch", "Mfg Date", "Expiry", "Location"]) expect(h).not.toContain(gone);
    expect(h[h.length - 1]).toBe("Basic Amount");
    expect(render("")).toContain("Add…");
    expect(render("")).not.toContain("Add location"); // no location in the product master, so none is asked
    expect(render("B-17")).toContain("B-17");
  });
  it("shows no More column for a product with no location, batch or expiry, and asks the location when the master has one", () => {
    const of = (over: Partial<Product>) => { const p = { ...product, tracksBatch: false, tracksExpiry: false, ...over }; return renderToStaticMarkup(createElement(LinesGrid, {
      kind: "bill", lines: [{ ...blankLine(), productId: "1" }], onChange: () => {}, lookups, products: new Map([["1", p]]), readOnly: false, errors: {}, calendar: "AD", clearError: () => {}, contextKey: "c",
    })); };
    expect(heads(of({}))).not.toContain("More");
    expect(of({ defaultLocationId: 3 })).toContain("Add location");
    expect(of({})).toContain("Litre"); // the unit column shows the unit name
  });
  it("a challan keeps its own batch / expiry columns", () => {
    const h = heads(render("", "challan"));
    expect(h).toEqual(expect.arrayContaining(["Mfg Date", "Expiry"]));
  });
  it("stock entries group batch and expiry in More while keeping the header location separate", () => {
    const h = renderToStaticMarkup(createElement(LinesGrid, {
      kind: "challan", compactTracking: true, lines: [{ ...blankLine(), productId: "1", qty: "2" }], onChange: () => {}, lookups,
      products: new Map([["1", product]]), readOnly: false, errors: {}, calendar: "AD", clearError: () => {}, contextKey: "c",
    }));
    const headers = heads(h);
    expect(headers.indexOf("More")).toBe(headers.indexOf("Product") + 1);
    for (const hidden of ["Mfg Date", "Expiry", "Location"]) expect(headers).not.toContain(hidden);
    expect(h).toContain("Add…");
    expect(h).not.toContain("Add location");
  });
  it("any filled batch field counts as filled", () => {
    expect(hasBatch({ locationId: "", batchNo: "", manufactureDate: "", expiryDate: "" })).toBe(false);
    expect(hasBatch({ locationId: "", batchNo: " ", manufactureDate: "", expiryDate: "" })).toBe(false);
    expect(hasBatch({ locationId: "", batchNo: "", manufactureDate: "", expiryDate: "2027-01-01" })).toBe(true);
    expect(hasBatch({ locationId: "2", batchNo: "", manufactureDate: "", expiryDate: "" })).toBe(true);
  });
});
