import { describe, expect, it } from "vitest";
import { splitTermsOverLines } from "../shared/purchaseRegister";
import { sum } from "../shared/purchase-calculation";
import { moveColumn, orderColumns, withSetup } from "../src/lib/purchaseRegisterSetups";
import { arrange, collapse, filterRows, layout, moveTo, registerColumns, registerRows } from "../src/lib/purchaseRegister";

const M = 1_000_000n;

describe("Purchase Register: terms over item lines", () => {
  const lines = [{ id: 1, basic: 100n * M }, { id: 2, basic: 200n * M }];

  it("keeps a line term on its line and shares a header term to the paisa", () => {
    const out = splitTermsOverLines(lines, [
      { id: 10, termId: 1, lineId: 1, nature: "DEDUCTIVE", amount: 10n * M },
      { id: 11, termId: 2, lineId: null, nature: "ADDITIVE", amount: 100n * M },
    ], []);
    expect(out.get(1)!.get(1)).toBe(-10n * M);
    expect(out.get(2)!.has(1)).toBe(false);
    expect(sum([out.get(1)!.get(2)!, out.get(2)!.get(2)!])).toBe(100n * M);
    expect(out.get(1)!.get(2)).toBe(31_030_000n); // 90 of 290
  });

  it("uses the stored landed-cost split when there is one", () => {
    const out = splitTermsOverLines(lines, [{ id: 11, termId: 2, lineId: null, nature: "ADDITIVE", amount: 30n * M }],
      [{ documentTermId: 11, lineId: 1, amount: 20n * M }, { documentTermId: 11, lineId: 2, amount: 10n * M }]);
    expect(out.get(1)!.get(2)).toBe(20n * M);
    expect(out.get(2)!.get(2)).toBe(10n * M);
  });
});

describe("Purchase Register: rows", () => {
  const line = (id: number, name: string, group: string, basic: string) => ({
    id, productId: id, locationId: null, productName: name, productCode: name, productType: "STOCK", hsn: null, productGroup: group, productSubGroup: "General", stockCategory: null, location: null,
    unit: "KG", qty: "2", rate: "50", basic, net: basic, terms: { "7": "-1.50" },
  });
  const bill = (id: number, vendorName: string, area: string | null, sign: 1 | -1, lines: ReturnType<typeof line>[]) => ({
    id, sign, lines, vendorName, vendorCode: vendorName, area, subArea: null, branchName: "Main", invoiceDate: "2025-10-14", invoiceNumber: `000${id}`, fiscalYear: "2082/083",
    state: "POSTED", invoiceType: "LOCAL", purchaseType: "GOODS_PURCHASE_OTHERS", pan: null, vendorInvoiceDate: null, vendorInvoiceNo: null, subLedgerName: null, agentName: null,
  });
  const data = { total: 2, termColumns: [{ id: 7, name: "Discount" }], rows: [
    bill(1, "Ram", "Birgunj", 1, [line(1, "Rice", "Food", "100.00"), line(2, "Soap", "Household", "200.00")]),
    bill(2, "Sita", null, -1, [line(3, "Oil", "Food", "40.00")]),
  ] } as any;
  const rows = registerRows(data, "AD");

  it("takes returns away and adds up", () => {
    const total = collapse(rows, "t");
    expect([total.basic, total.qty, total.bills, total.terms["7"]]).toEqual([260, 2, 2, -1.5]);
  });

  it("adds ticks inside the product family and narrows across families", () => {
    const names = (f: Record<string, string[]>, search = "") => filterRows(rows, f, search).map((r) => r.product);
    expect(names({ productGroup: ["Household"], product: ["Oil (Oil)"] })).toEqual(["Soap", "Oil"]);
    expect(names({ productGroup: ["Food"], area: ["Birgunj"] })).toEqual(["Rice"]);
    expect(names({ area: ["Not set"] })).toEqual(["Oil"]);
    expect(names({}, "sit")).toEqual(["Oil"]);
  });

  it("groups two levels with subtotals, or one row per group", () => {
    const columns = registerColumns(data.termColumns, rows);
    const full = layout(rows, { levels: ["area", "product"], totalsOnly: false, sort: null, order: [], columns });
    expect(full.map((e) => e.kind === "row" ? `row:${e.row.product}` : `${e.kind}:${e.level}:${e.label}:${e.row.basic}`)).toEqual([
      "group:0:Birgunj:300", "group:1:Rice (Rice):100", "row:Rice", "subtotal:1:Rice (Rice):100", "group:1:Soap (Soap):200", "row:Soap", "subtotal:1:Soap (Soap):200", "subtotal:0:Birgunj:300",
      "group:0:Not set:-40", "group:1:Oil (Oil):-40", "row:Oil", "subtotal:1:Oil (Oil):-40", "subtotal:0:Not set:-40"]);
    const above = layout(rows, { levels: ["area", "product"], totalsOnly: false, totalsPlacement: "above", sort: null, order: [], columns });
    expect(above.some((e) => e.kind === "subtotal")).toBe(false);
    expect(above.slice(0, 4).map((e) => e.kind)).toEqual(["group", "group", "row", "group"]);
    const totals = layout(rows, { levels: ["area"], totalsOnly: true, sort: { id: "basic", dir: 1 }, order: [], columns });
    expect(totals.map((e) => e.row.basic)).toEqual([-40, 300]);
  });

  it("moves a row to a typed sequence number", () => {
    expect(arrange(rows, moveTo(rows, "2:3", 1)).map((r) => r.key)).toEqual(["2:3", "1:1", "1:2"]);
    expect(moveTo(rows, "1:1", 99)).toEqual(["1:2", "2:3", "1:1"]);
  });
});

describe("Purchase Register: column order and setups", () => {
  const cols = (...ids: string[]) => ids.map((id) => ({ id }));
  const ids = (list: { id: string }[]) => list.map((c) => c.id);

  it("drags a column to where another one is", () => {
    expect(moveColumn(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    expect(moveColumn(["a", "b", "c"], "a", "c")).toEqual(["b", "c", "a"]);
  });

  it("keeps the saved order and puts a new column after its usual neighbour", () => {
    expect(ids(orderColumns(cols("date", "basic", "vat", "net"), ["net", "basic", "date", "gone"]))).toEqual(["net", "basic", "vat", "date"]);
  });

  it("replaces a setup saved under the same name", () => {
    const setup = (name: string, search: string) => ({ name, search, period: null, filters: {}, levels: [], totalsOnly: false, sort: null, shown: {}, columnOrder: [] });
    const list = withSetup(withSetup([], setup("Area", "a")), setup("area", "b"));
    expect(list.map((s) => [s.name, s.search])).toEqual([["area", "b"]]);
  });
});
