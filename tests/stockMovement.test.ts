import { describe, expect, it } from "vitest";
import type { StockLedgerResult, StockLedgerRow } from "../src/api";
import { MOVEMENT_KINDS, collapse, filterRows, ledgerRows, movementColumns, movementKindOf } from "../src/lib/stockLedger";

// The Stock Movement report: the Stock Ledger's lines, added up by what moved the stock. Opening + every kind of movement = closing, always.
const apiRow = (o: Partial<StockLedgerRow>): StockLedgerRow => ({
  key: "k", kind: "MOVEMENT", date: "2026-08-05", productId: 1, code: "P1", product: "Rice", unit: "KG", group: "Food", subGroup: "Grain", category: null,
  locationId: null, location: null, batchNo: null, sourceType: "PURCHASE_BILL", docLabel: "Purchase bill", docNo: "PB-1", docId: 1, screen: "purchase-bills", party: "Vendor A",
  qty: "0", openQty: "0", balanceQty: "0", bucketQty: "0", ...o,
});
const result = (rows: StockLedgerRow[]): StockLedgerResult => ({ from: "2026-08-01", to: "2026-08-31", valued: false, rows });
const line = (n: number, docLabel: string, qty: number, balance: number, o: Partial<StockLedgerRow> = {}) =>
  apiRow({ key: `m${n}`, docLabel, docNo: `D${n}`, qty: String(qty), balanceQty: String(balance), bucketQty: String(balance), ...o });

// 10 brought forward, then: purchase +5, sale -3, that sale reversed +3, purchase return -2, transfer out -1 and in +1, adjustment -4 (damaged)
const rice = () => ledgerRows(result([
  apiRow({ key: "o1", kind: "OPENING", docLabel: "Opening balance", docNo: "", docId: null, screen: null, party: "", qty: "0", openQty: "10", balanceQty: null, bucketQty: null }),
  line(1, "Purchase bill", 5, 15), line(2, "Sales invoice", -3, 12), line(3, "Sales invoice reversal", 3, 15), line(4, "Purchase return", -2, 13),
  line(5, "Stock transfer", -1, 12), line(6, "Stock transfer", 1, 13), line(7, "Stock adjustment", -4, 9),
]), "AD");

describe("Stock Movement: what moved the stock", () => {
  it("puts every document in one kind: a reversal goes with its document, a return is its own kind", () => {
    expect(movementKindOf("Purchase bill")).toBe("purchase");
    expect(movementKindOf("Purchase bill reversal")).toBe("purchase");
    expect(movementKindOf("Purchase return")).toBe("purchaseReturn");
    expect(movementKindOf("Sales invoice reversal")).toBe("sale");
    expect(movementKindOf("Sales return")).toBe("saleReturn");
    expect(movementKindOf("Stock issue return")).toBe("issue");
    expect(movementKindOf("Physical stock")).toBe("physical");
    expect(movementKindOf("something new")).toBe("other");
    for (const k of ["purchase", "sale", "transfer", "other"]) expect(MOVEMENT_KINDS.some((x) => x.id === k)).toBe(true);
  });

  it("adds the movements of each kind, signed, and opening + kinds = closing", () => {
    const total = collapse(rice(), "t");
    expect(total.moves).toEqual({ purchase: 5, sale: 0, purchaseReturn: -2, transfer: 0, adjustment: -4 });
    expect(total.openQty).toBe(10);
    expect(total.closeQty).toBe(9);
    expect(total.openQty! + Object.values(total.moves).reduce((a, v) => a + v, 0)).toBe(total.closeQty);
  });

  it("keeps totals right across products, and for a filtered selection when the run is unbroken", () => {
    const two = [...rice(), ...ledgerRows(result([
      apiRow({ key: "p2", kind: "OPENING", productId: 2, code: "P2", product: "Dal", docLabel: "Opening balance", qty: "0", openQty: "4", balanceQty: null, bucketQty: null }),
      line(9, "Purchase bill", 6, 10, { productId: 2, code: "P2", product: "Dal" }),
    ]), "AD")];
    const all = collapse(two, "all");
    expect(all.moves.purchase).toBe(11);
    expect(all.openQty).toBe(14);
    expect(all.closeQty).toBe(19);
    const dalOnly = collapse(filterRows(two, { product: ["Dal (P2)"] }, ""), "dal");
    expect(dalOnly.moves).toEqual({ purchase: 6 });
    expect(dalOnly.openQty! + dalOnly.moves.purchase).toBe(dalOnly.closeQty);
  });

  it("a filter that hides a line makes opening and closing unknown, never wrong, while the kinds still add up", () => {
    const rows = filterRows(rice(), { docType: ["Purchase bill", "Stock adjustment"] }, "");
    const g = collapse(rows, "g");
    expect(g.moves).toEqual({ purchase: 5, adjustment: -4 });
    expect(g.openQty).toBeNull();
    expect(g.closeQty).toBeNull();
  });

  it("shows a column only for the kinds that happened, between opening and closing, and reads a group's value", () => {
    const kinds = [...new Set(rice().flatMap((r) => Object.keys(r.moves)))];
    const cols = movementColumns(false, kinds);
    const ids = cols.map((c) => c.id);
    expect(ids).toContain("kind:purchase");
    expect(ids).toContain("kind:adjustment");
    expect(ids).not.toContain("kind:saleReturn");
    expect(ids.indexOf("openQty")).toBeLessThan(ids.indexOf("kind:purchase"));
    expect(ids.indexOf("kind:adjustment")).toBeLessThan(ids.indexOf("closeQty"));
    const total = collapse(rice(), "t");
    expect(cols.find((c) => c.id === "kind:purchase")!.value(total)).toBe(5);
    expect(cols.find((c) => c.id === "kind:saleReturn")).toBeUndefined();
    expect(cols.find((c) => c.id === "kind:sale")!.value(total)).toBe(0); // happened, netted to nothing: a zero, not a blank
    expect(movementColumns(true, kinds).map((c) => c.id)).toEqual(expect.arrayContaining(["openValue", "inValue", "outValue", "closeValue"]));
    expect(ids).not.toContain("openValue");
  });
});
