import { describe, expect, it } from "vitest";
import { div, mul, roundTo, toMicro, ZERO, type Micro } from "../server/services/purchase/money";
import { replayProduct, valueAfterEach, type CostMethod, type CostMovement } from "../server/services/stockCostReplay";
import type { Mov } from "../server/services/stockValuation";
import type { StockLedgerResult, StockLedgerRow } from "../src/api";
import { collapse, filterRows, layout, ledgerColumns, ledgerRows, splitsBuckets } from "../src/lib/stockLedger";

// The costing rules as they were written inline in Stock Valuation before they moved to stockCostReplay.ts. Kept here as the reference:
// the value of the stock after the last movement of `list`, worked out from scratch.
function reference(list: CostMovement[], method: CostMethod, standard: Micro): Micro {
  const balance = list.reduce((a, m) => a + m.qty, ZERO);
  if (balance <= ZERO) return ZERO;
  if (method === "FIFO") {
    const layers = list.filter((m) => m.side && m.qty > ZERO).map((m) => ({ qty: m.qty, cost: m.cost ?? ZERO }));
    let issued = list.reduce((a, m) => a + (m.qty < ZERO ? -m.qty : !m.side ? -m.qty : ZERO), ZERO);
    if (issued < ZERO) issued = ZERO;
    for (const l of layers) { const take = issued < l.qty ? issued : l.qty; l.qty -= take; issued -= take; if (issued === ZERO) break; }
    return layers.reduce((a, l) => a + roundTo(mul(l.qty, l.cost), 2), ZERO);
  }
  if (method === "STANDARD_COST") return roundTo(mul(balance, standard), 2);
  const bought = list.filter((m) => m.side).reduce((a, m) => a + m.qty, ZERO);
  const cost = list.filter((m) => m.side).reduce((a, m) => a + mul(m.qty, m.cost ?? ZERO), ZERO);
  return bought > ZERO ? roundTo(mul(balance, div(cost, bought)), 2) : ZERO;
}

// small deterministic random numbers, so a failure can be repeated
const random = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
function movements(seed: number, n: number): CostMovement[] {
  const r = random(seed), out: CostMovement[] = [];
  for (let i = 0; i < n; i++) {
    const kind = r();
    const q = toMicro(1 + Math.floor(r() * 40) + (r() < 0.3 ? 0.5 : 0));
    // purchase receipts (with a cost, now and then none), issues, goods coming back (not a receipt), purchase returns (purchase side, out)
    if (kind < 0.4) out.push({ qty: q, side: true, cost: r() < 0.9 ? toMicro(5 + Math.floor(r() * 300) / 4) : null });
    else if (kind < 0.75) out.push({ qty: -q, side: false, cost: null });
    else if (kind < 0.88) out.push({ qty: q, side: false, cost: null });
    else out.push({ qty: -q, side: true, cost: toMicro(5 + Math.floor(r() * 300) / 4) });
  }
  return out;
}

describe("Stock cost replay: the value after each movement is the Stock Valuation value up to that movement", () => {
  for (const method of ["FIFO", "WEIGHTED_AVERAGE", "STANDARD_COST"] as CostMethod[]) {
    it(`${method}: matches the from-scratch rules after every movement (60 random histories)`, () => {
      const standard = toMicro(42.5);
      for (let seed = 1; seed <= 60; seed++) {
        const list = movements(seed, 30);
        const series = valueAfterEach(list, method, standard);
        expect(series).toHaveLength(list.length);
        for (let i = 0; i < list.length; i++) {
          expect(series[i], `${method} seed ${seed} after movement ${i + 1}`).toBe(reference(list.slice(0, i + 1), method, standard));
        }
      }
    });
  }

  it("FIFO worked by hand: 10 @ 100, 10 @ 200, sell 15 leaves 5 @ 200", () => {
    const list: CostMovement[] = [
      { qty: toMicro(10), side: true, cost: toMicro(100) }, { qty: toMicro(10), side: true, cost: toMicro(200) }, { qty: toMicro(-15), side: false, cost: null },
    ];
    expect(valueAfterEach(list, "FIFO", ZERO).map((v) => Number(v) / 1e6)).toEqual([1000, 3000, 1000]);
  });

  it("weighted average worked by hand: 10 @ 100, sell 5, buy 10 @ 200 values 15 at the average of all receipts (150)", () => {
    const list: CostMovement[] = [
      { qty: toMicro(10), side: true, cost: toMicro(100) }, { qty: toMicro(-5), side: false, cost: null }, { qty: toMicro(10), side: true, cost: toMicro(200) },
    ];
    expect(valueAfterEach(list, "WEIGHTED_AVERAGE", ZERO).map((v) => Number(v) / 1e6)).toEqual([1000, 500, 2250]);
  });

  it("a shortage (balance of zero or less) is worth nothing", () => {
    const list: CostMovement[] = [{ qty: toMicro(5), side: true, cost: toMicro(10) }, { qty: toMicro(-8), side: false, cost: null }];
    for (const m of ["FIFO", "WEIGHTED_AVERAGE", "STANDARD_COST"] as CostMethod[]) expect(valueAfterEach(list, m, toMicro(10))[1]).toBe(ZERO);
  });
});

let nextId = 1;
const mov = (d: string, qty: number, o: Partial<Mov> = {}): Mov => ({
  productId: 1, locationId: null, batchNo: null, id: nextId++, sid: 1, d, qty: toMicro(qty), side: qty > 0 && o.st !== "SALES_RETURN", cost: null, st: qty > 0 ? "PURCHASE_BILL" : "SALES_INVOICE", ...o,
});

describe("Stock ledger replay of one product", () => {
  const list = [
    mov("2026-07-20", 10, { cost: toMicro(100), locationId: 1 }),
    mov("2026-08-02", 10, { cost: toMicro(200), locationId: 2, batchNo: "B1" }),
    mov("2026-08-10", -6, { locationId: 1 }),
    mov("2026-08-20", 4, { cost: toMicro(150), locationId: 1 }),
    mov("2026-08-25", -9, { locationId: 2, batchNo: "B1" }),
  ];

  it("quantity only: opening + movements = closing, with running balances", () => {
    const r = replayProduct(list, "2026-08-01", null);
    expect(r.openQty).toBe(toMicro(10));
    expect(r.openValue).toBe(ZERO);
    expect(r.moves.map((m) => Number(m.balance) / 1e6)).toEqual([20, 14, 18, 9]);
    expect(r.closeQty).toBe(toMicro(9));
    expect(r.moves.every((m) => m.after === null && m.delta === null)).toBe(true);
    expect(r.closeValue).toBeNull();
  });

  it("the balance of a location and batch is its own", () => {
    const r = replayProduct(list, "2026-08-01", null);
    expect(r.moves.map((m) => `${m.mov.locationId}:${Number(m.bucket) / 1e6}`)).toEqual(["2:10", "1:4", "1:8", "2:1"]);
  });

  it("opening quantity is split by location and batch and adds up to the product", () => {
    const r = replayProduct(list, "2026-08-15", null);
    expect(r.openBuckets.map((b) => `${b.locationId}:${b.batchNo ?? ""}:${Number(b.qty) / 1e6}`).sort()).toEqual(["1::4", "2:B1:10"]);
    expect(r.openBuckets.reduce((a, b) => a + b.qty, ZERO)).toBe(r.openQty);
  });

  it("with value: opening value + the change in value of every movement = closing value, at any starting day", () => {
    for (const method of ["FIFO", "WEIGHTED_AVERAGE", "STANDARD_COST"] as CostMethod[]) {
      for (const from of ["2026-07-01", "2026-07-25", "2026-08-02", "2026-08-15", "2026-09-01"]) {
        const r = replayProduct(list, from, { method, standard: toMicro(120) });
        const moved = r.moves.reduce((a, m) => a + m.delta!, ZERO);
        expect(r.openValue + moved, `${method} from ${from}`).toBe(r.closeValue!);
        expect(r.closeValue, `${method} from ${from}`).toBe(valueAfterEach(list, method, toMicro(120)).at(-1));
        expect(r.openBuckets.reduce((a, b) => a + b.value, ZERO), `${method} from ${from}`).toBe(r.openValue);
      }
    }
  });

  it("a period with no movements still reports what was brought forward", () => {
    const r = replayProduct(list, "2026-09-01", { method: "FIFO", standard: ZERO });
    expect(r.moves).toHaveLength(0);
    expect(r.openQty).toBe(r.closeQty);
    expect(r.openValue).toBe(r.closeValue!);
  });

  it("keeps opening stock dated on the period start out of In qty and In value", () => {
    const opening = mov("2026-08-01", 10, { st: "OPENING_STOCK", cost: toMicro(100), locationId: 1 });
    const receipt = mov("2026-08-01", 4, { st: "PURCHASE_BILL", cost: toMicro(150), locationId: 1 });
    for (const method of ["FIFO", "WEIGHTED_AVERAGE", "STANDARD_COST"] as CostMethod[]) {
      const r = replayProduct([opening, receipt], "2026-08-01", { method, standard: toMicro(120) });
      expect(r.openQty, method).toBe(toMicro(10));
      expect(r.openBuckets.reduce((a, b) => a + b.qty, ZERO), method).toBe(toMicro(10));
      expect(r.moves.map((m) => m.mov.st), method).toEqual(["PURCHASE_BILL"]);
      expect(r.moves[0].mov.qty, method).toBe(toMicro(4));
    }
  });
});

// ---------- the browser side: grouping, filtering and totals ----------
const apiRow = (o: Partial<StockLedgerRow>): StockLedgerRow => ({
  key: "k", kind: "MOVEMENT", date: "2026-08-05", productId: 1, code: "P1", product: "Rice", unit: "KG", group: "Food", subGroup: "Grain", category: null,
  locationId: null, location: null, batchNo: null, sourceType: "PURCHASE_BILL", docLabel: "Purchase bill", docNo: "PB-1", docId: 1, screen: "purchase-bills", party: "Vendor A",
  qty: "0", openQty: "0", balanceQty: "0", bucketQty: "0", ...o,
});
const result = (valued: boolean, rows: StockLedgerRow[]): StockLedgerResult => ({ from: "2026-08-01", to: "2026-08-31", valued, rows });

describe("Stock Ledger Report screen logic", () => {
  const rows = ledgerRows(result(true, [
    apiRow({ key: "o1", kind: "OPENING", docLabel: "Opening balance", docNo: "", docId: null, screen: null, party: "", qty: "0", openQty: "10", balanceQty: null, bucketQty: null, openValue: "1000.00", value: "0.00", balanceValue: null }),
    apiRow({ key: "m1", qty: "10", balanceQty: "20", bucketQty: "20", openValue: "0.00", value: "2000.00", balanceValue: "3000.00", rate: "200", receiptCost: "200" }),
    apiRow({ key: "m2", docLabel: "Sales invoice", docNo: "SI-1", screen: "sales-invoices", sourceType: "SALES_INVOICE", party: "Customer B", qty: "-4", balanceQty: "16", bucketQty: "16", openValue: "0.00", value: "-600.00", balanceValue: "2400.00", rate: "150" }),
    apiRow({ key: "m3", productId: 2, code: "P2", product: "Oil", unit: "LTR", docLabel: "Sales invoice", docNo: "SI-2", qty: "-1", balanceQty: "-1", bucketQty: "-1", openValue: "0.00", value: "0.00", balanceValue: "0.00" }),
  ]), "AD");

  it("a group's closing is opening + in - out, in quantity and in value", () => {
    const rice = collapse(rows.filter((r) => r.code === "P1"), "g");
    expect(rice).toMatchObject({ openQty: 10, inQty: 10, outQty: 4, closeQty: 16, openValue: 1000, inValue: 2000, outValue: 600, closeValue: 2400 });
  });

  it("opening lines come first inside a product group, and group totals equal the last line's balance", () => {
    const columns = ledgerColumns(true);
    const entries = layout(rows, { levels: ["product"], totalsOnly: false, sort: null, columns });
    const rice = entries.filter((e) => e.kind === "row" && e.row.code === "P1").map((e) => e.kind === "row" ? e.row.kind : "");
    expect(rice).toEqual(["OPENING", "MOVEMENT", "MOVEMENT"]);
    const header = entries.find((e) => e.kind === "group" && e.label.startsWith("Rice"));
    expect(header && header.kind === "group" && header.row.closeQty).toBe(16);
    const headerIndex = entries.findIndex((e) => e.kind === "group" && e.label.startsWith("Rice"));
    const subtotalIndex = entries.findIndex((e) => e.kind === "subtotal" && e.label.startsWith("Rice"));
    expect(subtotalIndex).toBeGreaterThan(entries.findLastIndex((e) => e.kind === "row" && e.row.code === "P1"));
    expect(subtotalIndex).toBeGreaterThan(headerIndex);
    const above = layout(rows, { levels: ["product"], totalsOnly: false, totalsPlacement: "above", sort: null, columns });
    expect(above.some((e) => e.kind === "subtotal")).toBe(false);
    expect(above.find((e) => e.kind === "group" && e.label.startsWith("Rice"))?.row.closeQty).toBe(16);
  });

  it("totals only gives one row per group; sorting by a column reorders groups", () => {
    const columns = ledgerColumns(false);
    const totals = layout(rows, { levels: ["product"], totalsOnly: true, sort: { id: "closeQty", dir: 1 }, columns });
    expect(totals.map((e) => e.kind === "row" ? e.row.code : "")).toEqual(["P2", "P1"]);
  });

  it("filters by document type and by search, and mixed units are flagged", () => {
    expect(filterRows(rows, { docType: ["Sales invoice"] }, "").map((r) => r.key)).toEqual(["m2", "m3"]);
    expect(filterRows(rows, {}, "customer b").map((r) => r.key)).toEqual(["m2"]);
    expect(collapse(rows, "all").unit).toBe("Mixed");
  });

  it("without values the value columns are not offered", () => {
    expect(ledgerColumns(false).some((c) => c.kind === "money")).toBe(false);
    expect(ledgerColumns(true).some((c) => c.id === "closeValue")).toBe(true);
  });

  it("keeps a product with only opening stock visible and calculates its balance rate", () => {
    const openingOnly = ledgerRows(result(true, [apiRow({ kind: "OPENING", docLabel: "Opening balance", docNo: "", docId: null, screen: null, party: "", qty: "0", openQty: "4", balanceQty: null, bucketQty: null, openValue: "100.00", value: "0.00", balanceValue: null })]), "AD");
    expect(openingOnly).toHaveLength(1);
    expect(openingOnly[0].openRate).toBe(25);
    expect(collapse(openingOnly, "opening-only")).toMatchObject({ openQty: 4, closeQty: 4, openValue: 100, closeValue: 100, balanceRate: 25 });
  });

  it("orders valued columns by Opening, In, Out, Balance and shows only Balance Rate by default", () => {
    const columns = ledgerColumns(true);
    const afterBatch = columns.slice(columns.findIndex((c) => c.id === "batch") + 1);
    expect(afterBatch.map((c) => c.id)).toEqual([
      "openQty", "openRate", "openValue", "inQty", "inRate", "inValue", "outQty", "outRate", "outValue",
      "closeQty", "balanceRate", "closeValue", "receiptCost", "bucketQty",
    ]);
    expect(afterBatch.filter((c) => c.kind === "rate" && !c.off).map((c) => c.id)).toEqual(["balanceRate"]);
  });
});

describe("Stock Ledger Report: a group's opening and closing are the stock that really stood at its start and end", () => {
  const line = (o: Partial<StockLedgerRow>) => apiRow({ openValue: "0.00", ...o });
  const rice = (valued: boolean) => ledgerRows(result(valued, [
    line({ key: "o", kind: "OPENING", docLabel: "Opening balance", docNo: "", docId: null, screen: null, party: "", openQty: "10", balanceQty: null, bucketQty: null, ...(valued ? { openValue: "1000.00", value: "0.00", balanceValue: null } : {}) }),
    line({ key: "a", date: "2026-08-10", qty: "10", balanceQty: "20", bucketQty: "20", ...(valued ? { value: "2000.00", balanceValue: "3000.00" } : {}) }),
    line({ key: "b", date: "2026-08-20", qty: "-5", balanceQty: "15", bucketQty: "15", docLabel: "Sales invoice", sourceType: "SALES_INVOICE", party: "Customer B", ...(valued ? { value: "-1000.00", balanceValue: "2000.00" } : {}) }),
    line({ key: "c", date: "2026-09-10", qty: "-3", balanceQty: "12", bucketQty: "12", docLabel: "Sales invoice", sourceType: "SALES_INVOICE", party: "Customer C", ...(valued ? { value: "-600.00", balanceValue: "1400.00" } : {}) }),
  ]), "AD");
  const totals = (rows: ReturnType<typeof rice>, levels: string[]) => Object.fromEntries(layout(rows, { levels, totalsOnly: true, sort: null, columns: ledgerColumns(false) })
    .flatMap((e) => (e.kind === "row" ? [[e.row.dims[levels[0]], e.row]] : [])));

  it("by month: September opens with what August closed with", () => {
    const m = totals(rice(false), ["month"]);
    expect(m["2026-08 August"]).toMatchObject({ openQty: 10, inQty: 10, outQty: 5, closeQty: 15 });
    expect(m["2026-09 September"]).toMatchObject({ openQty: 15, inQty: 0, outQty: 3, closeQty: 12 });
  });

  it("by document type: each type shows the stock before its first and after its last line", () => {
    const d = totals(rice(false), ["docType"]);
    expect(d["Opening balance"]).toMatchObject({ openQty: 10, closeQty: 10 });
    expect(d["Purchase bill"]).toMatchObject({ openQty: 10, inQty: 10, closeQty: 20 });
    expect(d["Sales invoice"]).toBeDefined();
  });

  it("with value: the month's opening and closing value are the product's value at its start and end", () => {
    const m = totals(rice(true), ["month"]);
    expect(m["2026-08 August"]).toMatchObject({ openValue: 1000, closeValue: 2000 });
    expect(m["2026-09 September"]).toMatchObject({ openValue: 2000, closeValue: 1400 });
  });

  it("a filter that hides a line between two shown ones leaves opening and closing unknown, not wrong", () => {
    const shown = filterRows(rice(false), { party: ["Vendor A", "Customer C"] }, "");
    const g = collapse(shown, "g");
    expect(shown.map((r) => r.key)).toEqual(["a", "c"]);
    expect(g).toMatchObject({ inQty: 10, outQty: 3, openQty: null, closeQty: null });
  });

  it("a filter that keeps an unbroken run still gives the true balances", () => {
    const g = collapse(filterRows(rice(false), { docType: ["Sales invoice"] }, ""), "g");
    expect(g).toMatchObject({ openQty: 20, inQty: 0, outQty: 8, closeQty: 12 });
  });

  it("by location: quantity is each location's own; value is not told per location", () => {
    const two = ledgerRows(result(true, [
      line({ key: "o1", kind: "OPENING", locationId: 1, location: "Store", docLabel: "Opening balance", docNo: "", docId: null, screen: null, party: "", openQty: "10", balanceQty: null, bucketQty: null, openValue: "1000.00", value: "0.00", balanceValue: null }),
      line({ key: "m1", date: "2026-08-05", locationId: 2, location: "Shop", qty: "4", balanceQty: "14", bucketQty: "4", value: "400.00", balanceValue: "1400.00" }),
      line({ key: "m2", date: "2026-08-06", locationId: 1, location: "Store", docLabel: "Sales invoice", qty: "-6", balanceQty: "8", bucketQty: "4", value: "-600.00", balanceValue: "800.00" }),
    ]), "AD");
    const by = totals(two, ["location"]);
    expect(by["Store"]).toMatchObject({ openQty: 10, outQty: 6, closeQty: 4, openValue: null, closeValue: null });
    expect(by["Shop"]).toMatchObject({ openQty: 0, inQty: 4, closeQty: 4 });
    expect(splitsBuckets(["location"], {})).toBe(true);
    expect(splitsBuckets(["product"], { batch: ["B1"] })).toBe(true);
    expect(splitsBuckets(["month"], { docType: ["Purchase bill"] })).toBe(false);
  });

  it("the whole report (no filter) still adds up: opening + in - out = closing", () => {
    for (const valued of [false, true]) {
      const g = collapse(rice(valued), "all");
      expect(g.openQty! + g.inQty - g.outQty).toBe(g.closeQty);
      if (valued) expect(g.openValue! + g.inValue - g.outValue).toBe(g.closeValue);
    }
  });
});

describe("Stock Summary: the ledger grouped by product group then product, totals only", () => {
  const line = (o: Partial<StockLedgerRow>) => apiRow({ openValue: "0.00", ...o });
  const rows = ledgerRows(result(true, [
    line({ key: "ro", kind: "OPENING", docLabel: "Opening balance", docNo: "", docId: null, screen: null, party: "", openQty: "10", balanceQty: null, bucketQty: null, openValue: "1000.00", value: "0.00", balanceValue: null }),
    line({ key: "r1", qty: "10", balanceQty: "20", bucketQty: "20", value: "2000.00", balanceValue: "3000.00" }),
    line({ key: "r2", qty: "-4", balanceQty: "16", bucketQty: "16", docLabel: "Sales invoice", sourceType: "SALES_INVOICE", value: "-600.00", balanceValue: "2400.00" }),
    line({ key: "f1", productId: 2, code: "P2", product: "Flour", qty: "5", balanceQty: "5", bucketQty: "5", value: "250.00", balanceValue: "250.00" }),
    line({ key: "o1", productId: 3, code: "P3", product: "Oil", group: "Drinks", subGroup: "Oils", unit: "LTR", qty: "-1", balanceQty: "-1", bucketQty: "-1", value: "0.00", balanceValue: "0.00" }),
  ]), "AD");
  const entries = layout(rows, { levels: ["productGroup", "product"], totalsOnly: true, sort: null, columns: ledgerColumns(true) });

  it("gives one row per product, each with opening, in, out and balance, in quantity and value", () => {
    const products = entries.flatMap((e) => (e.kind === "row" ? [e.row] : []));
    expect(products.map((r) => r.code)).toEqual(["P3", "P2", "P1"]); // groups A-Z (Drinks, Food), then products A-Z inside (Flour, Rice)
    expect(products.find((r) => r.code === "P1")).toMatchObject({ openQty: 10, inQty: 10, outQty: 4, closeQty: 16, openValue: 1000, inValue: 2000, outValue: 600, closeValue: 2400 });
    expect(products.find((r) => r.code === "P2")).toMatchObject({ openQty: 0, inQty: 5, outQty: 0, closeQty: 5, closeValue: 250 });
  });

  it("subtotals each product group and the grand total adds every product", () => {
    const food = entries.find((e) => e.kind === "subtotal" && e.label === "Food");
    expect(food && food.row).toMatchObject({ openQty: 10, inQty: 15, outQty: 4, closeQty: 21, closeValue: 2650 });
    expect(collapse(rows, "total")).toMatchObject({ inQty: 15, outQty: 5 });
  });
});
