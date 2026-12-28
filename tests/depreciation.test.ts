import { describe, expect, it } from "vitest";
import { absorbedThirds, accumulatedAt, fyMonth, fyOf, intangibleYear, parseBs, poolYears, type BookAsset, type TaxAsset } from "../shared/depreciation";

const rs = (n: number) => BigInt(Math.round(n * 100));
const asset = (cost: number, on: string, extra: Partial<TaxAsset> = {}): TaxAsset =>
  ({ id: 1, pool: "B", cost: rs(cost), acquired: parseBs(on), disposed: null, proceeds: 0n, lifeMonths: null, priorAccumulated: 0n, fromOpening: false, ...extra });
const opening = (fy: number, base: number, extra: Record<string, unknown> = {}) => ({ fy, pool: "B" as const, openingBase: rs(base), repair: 0n, emptied: false, extraRate: false, ...extra });

describe("tax depreciation", () => {
  it("names fiscal years and splits purchases into thirds by month", () => {
    expect([fyOf(parseBs("2083.04.01")), fyOf(parseBs("2084.03.32")), fyMonth(parseBs("2083.04.01")), fyMonth(parseBs("2084.03.01"))]).toEqual([2083, 2083, 1, 12]);
    expect(["2083.04.01", "2083.09.30", "2083.10.01", "2083.12.30", "2084.01.01", "2084.03.31"].map((d) => absorbedThirds(parseBs(d)))).toEqual([3, 3, 2, 2, 1, 1]);
  });
  it("adds two thirds of a Falgun purchase now and the rest next year", () => {
    const [y1, y2] = poolYears("B", [asset(60000, "2083.11.10")], [opening(2083, 100000)], 2084);
    expect([y1.absorbed, y1.base, y1.depreciation, y1.closing, y1.carryForward]).toEqual([rs(40000), rs(140000), rs(35000), rs(105000), rs(20000)]);
    expect([y2.opening, y2.broughtForward, y2.base, y2.depreciation]).toEqual([rs(105000), rs(20000), rs(125000), rs(31250)]);
  });
  it("claims a small remainder in full, limits repairs to 7% and gives the extra third", () => {
    expect(poolYears("B", [], [opening(2083, 2500)], 2083)[0].closing).toBe(0n);
    const [y1, y2] = poolYears("B", [], [opening(2083, 100000, { repair: rs(10000) })], 2084);
    expect([y1.repairAllowed, y1.repairExcess]).toEqual([rs(7000), rs(3000)]);
    expect(y2.base).toBe(rs(78000));
    expect(poolYears("B", [], [opening(2083, 90000, { extraRate: true })], 2083)[0].depreciation).toBe(rs(30000));
  });
  it("takes sale proceeds out of the pool: a gain below zero, a loss when the pool is emptied", () => {
    const sold = asset(50000, "2081.05.01", { fromOpening: true, disposed: parseBs("2083.05.01"), proceeds: rs(30000) });
    const [over] = poolYears("B", [sold], [opening(2083, 20000)], 2083);
    expect([over.base, over.depreciation, over.gain]).toEqual([0n, 0n, rs(10000)]);
    const [gone] = poolYears("B", [sold], [opening(2083, 45000, { emptied: true })], 2083);
    expect([gone.loss, gone.closing, gone.depreciation]).toEqual([rs(15000), 0n, 0n]);
  });
  it("writes an intangible off over its life", () => {
    const soft = asset(90000, "2083.11.01", { pool: "E", lifeMonths: 36 });
    expect([2083, 2084, 2085, 2086].map((y) => intangibleYear(soft, y).depreciation)).toEqual([rs(30000), rs(30000), rs(30000), 0n]);
  });
});

describe("book depreciation", () => {
  const base: BookAsset = { cost: rs(120000), salvage: 0n, method: "STRAIGHT_LINE", lifeMonths: 60, ratePercent: null, start: parseBs("2083.10.05"), priorAccumulated: 0n, disposed: null };
  it("charges straight line from the month in use and stops at the salvage value", () => {
    expect([accumulatedAt(base, 2083, 6), accumulatedAt(base, 2083, 7), accumulatedAt(base, 2083, 12), accumulatedAt(base, 2099, 12)]).toEqual([0n, rs(2000), rs(12000), rs(120000)]);
    expect(accumulatedAt({ ...base, salvage: rs(20000) }, 2099, 12)).toBe(rs(100000));
    expect(accumulatedAt({ ...base, disposed: parseBs("2083.12.01") }, 2090, 1)).toBe(rs(4000));
  });
  it("charges written down value on the value at the start of each year", () => {
    const wdv: BookAsset = { ...base, method: "WRITTEN_DOWN_VALUE", ratePercent: 20, start: parseBs("2083.04.01") };
    expect([accumulatedAt(wdv, 2083, 6), accumulatedAt(wdv, 2083, 12), accumulatedAt(wdv, 2084, 12)]).toEqual([rs(12000), rs(24000), rs(43200)]);
  });
});
