import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MASTERS } from "../shared/masters";
import type { PLookups } from "../src/api";
import { LinesGrid } from "../src/components/purchase/LinesGrid";
import { emptyForm, fieldOf, toForm, toPayload } from "../src/lib/form";
import { blankLine, type Product } from "../src/lib/purchaseForm";

describe("product alternate units", () => {
  const productDef = MASTERS.products;

  it("uses a persisted product checkbox to enable alternate-unit rows", () => {
    const field = fieldOf(productDef, "useAlternateUnits");
    expect(field.type).toBe("checkbox");
    expect(field.formOnly).toBeUndefined();
    expect(fieldOf(productDef, "alternateUnits").hideIf).toEqual({ field: "useAlternateUnits", in: ["false"] });
  });

  it("restores the checkbox value from an existing product", () => {
    const form = toForm(productDef, { id: 1, type: "STOCK", useAlternateUnits: true, alternateUnits: [{ unitId: 2, conversionFactor: "12.00" }] });
    expect(form.useAlternateUnits).toBe(true);
  });

  it("sends configured alternate units and the enable flag", () => {
    const form = emptyForm(productDef);
    form.type = "STOCK";
    form.useAlternateUnits = true;
    form.alternateUnits = JSON.stringify([{ unitId: "2", conversionFactor: "12" }]);

    const payload = toPayload(productDef, form, "new");
    expect(payload.useAlternateUnits).toBe(true);
    expect(payload.alternateUnits).toEqual([{ unitId: 2, conversionFactor: 12 }]);
  });

  it("omits alternate rows from the payload when the checkbox is off", () => {
    const form = emptyForm(productDef);
    form.type = "STOCK";
    form.useAlternateUnits = false;
    form.alternateUnits = JSON.stringify([{ unitId: "2", conversionFactor: "12" }]);

    const payload = toPayload(productDef, form, "new");
    expect(payload.useAlternateUnits).toBe(false);
    expect(payload.alternateUnits).toEqual([]);
  });

  it("makes unit descriptions optional", () => {
    expect(fieldOf(MASTERS["product-units"], "description").required).not.toBe(true);
  });

  it("shows the selected alternate unit and base unit by name in a purchase bill", () => {
    const product: Product = {
      id: 1, code: "OIL", description: "Oil", type: "STOCK", isActive: true, baseUnitId: 1,
      tracksBatch: false, tracksExpiry: false, defaultLocationId: null, purchaseRate: "10",
      alternateUnits: [{ unitId: 2, conversionFactor: "12" }],
    };
    const lookups = {
      vendors: [], subLedgers: [], agents: [], locations: [],
      units: [{ id: 1, code: "LTR", name: "Litre", decimalPlaces: 2 }, { id: 2, code: "BOX", name: "Case", decimalPlaces: 0 }],
      products: [product], terms: [], fiscalYears: [],
    } as unknown as PLookups;
    const html = renderToStaticMarkup(createElement(LinesGrid, {
      kind: "bill", lines: [{ ...blankLine(), productId: "1", altUnitId: "2", qty: "1", rate: "10" }],
      onChange: () => {}, lookups, products: new Map([["1", product]]), readOnly: false, errors: {}, calendar: "AD",
      clearError: () => {}, contextKey: "test",
    }));

    expect(html).toContain('value="Case"');
    expect(html).toContain(">Litre</span>");
    expect(html).not.toContain('value="BOX"');
    expect(html).not.toContain(">LTR</span>");
  });
});
