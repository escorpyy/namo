import { describe, expect, it } from "vitest";
import { toMicro, ZERO } from "../server/services/purchase/money";
import { bucketIndex, bucketLabels, daysBetween, parseEdges, remainingLayers, splitValue } from "../server/services/stockAgingMath";

const mv = (d: string, qty: number) => ({ d, qty: toMicro(qty) });
const left = (r: ReturnType<typeof remainingLayers>) => r.layers.map((l) => [l.d, Number(l.qty) / 1e6]);

describe("Stock Aging: what is left on hand, by receipt date", () => {
  it("issues take the oldest stock first", () => {
    const r = remainingLayers([mv("2026-01-01", 10), mv("2026-02-01", 10), mv("2026-02-10", -12)]);
    expect(left(r)).toEqual([["2026-02-01", 8]]);
    expect(r.shortfall).toBe(ZERO);
  });
  it("an issue that empties the older layer carries on into the next one", () => {
    expect(left(remainingLayers([mv("2026-01-01", 5), mv("2026-01-05", 5), mv("2026-01-09", 5), mv("2026-01-10", -7)]))).toEqual([["2026-01-05", 3], ["2026-01-09", 5]]);
  });
  it("an over-issue is a shortfall, and the next receipt makes it good instead of showing as new stock", () => {
    const r = remainingLayers([mv("2026-01-01", 4), mv("2026-01-02", -6), mv("2026-01-03", 5)]);
    expect(r.shortfall).toBe(ZERO);
    expect(left(r)).toEqual([["2026-01-03", 3]]);
    expect(remainingLayers([mv("2026-01-01", 4), mv("2026-01-02", -6)])).toMatchObject({ shortfall: toMicro(2) });
  });
  it("keeps fractional quantities exact", () => {
    expect(left(remainingLayers([mv("2026-01-01", 2.5), mv("2026-01-02", -0.75)]))).toEqual([["2026-01-01", 1.75]]);
  });
});

describe("Stock Aging: age slabs", () => {
  it("labels the slabs and puts every age in exactly one", () => {
    const edges = [30, 60, 90];
    expect(bucketLabels(edges)).toEqual(["0–30", "31–60", "61–90", "Over 90"]);
    expect([0, 30, 31, 60, 61, 90, 91, 4000].map((d) => bucketIndex(d, edges))).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
  });
  it("reads the slab setting, and refuses one that makes no sense", () => {
    expect(parseEdges(undefined)).toEqual([30, 60, 90, 180]);
    expect(parseEdges(" 45, 90 ,180")).toEqual([45, 90, 180]);
    for (const bad of ["30,30", "60,30", "0,30", "10.5", "abc", "1,2,3,4,5,6,7,8,9"]) expect(() => parseEdges(bad), bad).toThrow();
  });
  it("counts whole days between dates, never below zero", () => {
    expect(daysBetween("2026-01-01", "2026-01-31")).toBe(30);
    expect(daysBetween("2026-02-28", "2026-03-01")).toBe(1);
    expect(daysBetween("2026-03-01", "2026-02-01")).toBe(0);
  });
});

describe("Stock Aging: spreading a product's value over its slabs", () => {
  const sum = (xs: bigint[]) => xs.reduce((a, x) => a + x, ZERO);
  it("splits in proportion to quantity and adds up to the value exactly", () => {
    const parts = splitValue(toMicro(100), [toMicro(1), toMicro(1), toMicro(1)]);
    expect(sum(parts)).toBe(toMicro(100)); // 33.33 + 33.33 + 33.34
    expect(parts.map((p) => Number(p) / 1e6)).toEqual([33.33, 33.33, 33.34]);
  });
  it("gives an empty slab no value, and a single slab all of it", () => {
    expect(splitValue(toMicro(250), [ZERO, toMicro(5), ZERO])).toEqual([ZERO, toMicro(250), ZERO]);
    expect(splitValue(toMicro(10), [ZERO, ZERO])).toEqual([ZERO, ZERO]);
  });
  it("adds up for awkward quantities and values", () => {
    for (const [v, q] of [[1234.57, [3.3, 7.7, 0.1]], [0.05, [1, 2, 4, 8]], [99999.99, [0.001, 123456.789]]] as [number, number[]][])
      expect(sum(splitValue(toMicro(v), q.map(toMicro)))).toBe(toMicro(v));
  });
});
