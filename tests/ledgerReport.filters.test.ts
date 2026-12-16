import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CheckList, filterParams, type Query } from "../src/screens/reports/LedgerReportScreen";

const q = (o: Partial<Query> = {}): Query => ({ from: "2025-07-17", to: "2026-07-16", ledgerIds: [1], allLedgers: false, subLedgerIds: [], productIds: [], posted: true, drafts: false, search: "", ...o });

describe("ledger report 'Other criteria' as checkboxes", () => {
  it("sends nothing special for the defaults: Posted only, nothing ticked in the lists", () => {
    expect(filterParams(q())).toEqual({ subLedgerId: undefined, productId: undefined, status: "POSTED" });
  });
  it("sends ticked sub-ledgers and products as lists", () => {
    expect(filterParams(q({ subLedgerIds: [4, 9], productIds: [2] })))
      .toEqual({ subLedgerId: "4,9", productId: "2", status: "POSTED" });
  });
  it("maps the two status checkboxes: Posted, Drafts, or both", () => {
    expect(filterParams(q({ posted: true, drafts: true })).status).toBe("ALL");
    expect(filterParams(q({ posted: false, drafts: true })).status).toBe("DRAFT");
    expect(filterParams(q({ posted: true, drafts: false })).status).toBe("POSTED");
  });
});

describe("CheckList (static render)", () => {
  const items = [{ id: 1, label: "Basmati Rice", find: "basmati rice rice01" }, { id: 2, label: "Mustard Oil", find: "mustard oil oil02" }];
  const html = (selected: number[] = [], list = items) => renderToStaticMarkup(createElement(CheckList, { title: "Products", items: list, selected, onChange: () => {}, placeholder: "Find a product…", emptyText: "No products yet." }));
  it("draws a checkbox per item, names only, and says nothing ticked means all", () => {
    const out = html();
    expect(out.match(/type="checkbox"/g)).toHaveLength(2);
    expect(out).toContain("Basmati Rice");
    expect(out).not.toContain("RICE01");
    expect(out).toContain("All (none ticked)");
  });
  it("shows what is ticked", () => {
    const out = html([2]);
    expect(out).toContain("1 selected");
    expect(out).toMatch(/checked=""[^>]*\/><span[^>]*>Mustard Oil/);
  });
  it("says so when the list is empty", () => {
    expect(html([], [])).toContain("No products yet.");
  });
});
