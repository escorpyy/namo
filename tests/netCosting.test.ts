import { describe, expect, it } from "vitest";
import { netCosting, type NetCostTerm } from "../shared/net-costing";
import { fmt, toMicro as M } from "../shared/purchase-calculation";

const line = (id: number, qty: string, basic: string) => ({ id, lineNumber: id, qty: M(qty), basicAmount: M(basic) });
const term = (o: Partial<NetCostTerm> & { name: string }): NetCostTerm => ({
  lineNumber: null, nature: "ADDITIVE", finalAmount: M("0"), category: "GENERAL", vatTreatment: "NONE", allocationBasis: null, ...o,
});
const f2 = (m: bigint) => fmt(m, 2);

describe("net costing", () => {
  const lines = [line(1, "10", "1000"), line(2, "5", "1000")];

  it("with no terms the net rate is the basic rate", () => {
    const r = netCosting(lines, []);
    expect(fmt(r.rows[0].netRate, 4)).toBe("100.0000");
    expect(fmt(r.rows[1].netRate, 4)).toBe("200.0000");
  });

  it("applies line terms first, then spreads header terms over the value after line terms", () => {
    const r = netCosting(lines, [
      term({ name: "Line discount", lineNumber: 1, nature: "DEDUCTIVE", finalAmount: M("100") }), // line 1: 900
      term({ name: "Trade discount", nature: "DEDUCTIVE", finalAmount: M("190") }), // 190 over 900 : 1000
    ]);
    expect(f2(r.rows[0].afterLineTerms)).toBe("900.00");
    expect(fmt(r.rows[0].rateAfterLineTerms, 2)).toBe("90.00");
    expect(f2(r.rows[0].headerTerms)).toBe("-90.00");
    expect(f2(r.rows[1].headerTerms)).toBe("-100.00");
    expect(fmt(r.rows[0].netRate, 2)).toBe("81.00");
    expect(fmt(r.rows[1].netRate, 2)).toBe("180.00");
    expect(f2(r.totals.netAmount)).toBe("1710.00"); // 2000 - 100 - 190
  });

  it("leaves VAT and Round Off out and reports them", () => {
    const r = netCosting(lines, [
      term({ name: "VAT 13%", vatTreatment: "INPUT_VAT", finalAmount: M("260") }),
      term({ name: "Round off", category: "ROUNDED", finalAmount: M("0.4") }),
      term({ name: "Freight", finalAmount: M("100") }),
    ]);
    expect(f2(r.totals.netAmount)).toBe("2100.00");
    expect(r.excluded.map((x) => x.name)).toEqual(["VAT 13%", "Round off"]);
  });

  it("spreads by quantity when the term says so, and the shares add up to the term exactly", () => {
    const r = netCosting(lines, [term({ name: "Handling", finalAmount: M("100"), allocationBasis: "QUANTITY" })]);
    expect(f2(r.rows[0].headerTerms)).toBe("66.67");
    expect(f2(r.rows[1].headerTerms)).toBe("33.33");
    expect(f2(r.totals.headerTerms)).toBe("100.00");
  });

  it("a zero-quantity line has a zero rate instead of failing", () => {
    const r = netCosting([line(1, "0", "0"), line(2, "4", "400")], [term({ name: "Freight", finalAmount: M("40") })]);
    expect(r.rows[0].netRate).toBe(0n);
    expect(fmt(r.rows[1].netRate, 2)).toBe("110.00");
  });

  it("reports a header term that has nothing to spread over", () => {
    const r = netCosting([line(1, "0", "0")], [term({ name: "Freight", finalAmount: M("40") })]);
    expect(f2(r.unallocated)).toBe("40.00");
  });
});
