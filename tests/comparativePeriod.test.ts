import { describe, expect, it } from "vitest";
import { previousYearPeriod, showComparativeRows } from "../src/lib/comparativePeriod";

const years = [
  { code: "2081/082", startDate: "2024-07-16T00:00:00.000Z", endDate: "2025-07-16T00:00:00.000Z" },
  { code: "2082/083", startDate: "2025-07-17T00:00:00.000Z", endDate: "2026-07-16T00:00:00.000Z" },
];
const period = (from: string, to: string) => previousYearPeriod(years, "2025-07-17", "2026-07-16", from, to);

describe("previous year comparative", () => {
  it("compares a full year with the whole of last year", () => {
    expect(period("2025-07-17", "2026-07-16")).toEqual({ fiscalYear: "2081/082", from: "2024-07-16", to: "2025-07-16" });
  });
  it("matches part of a year by position", () => {
    expect(period("2025-07-17", "2025-07-26")).toEqual({ fiscalYear: "2081/082", from: "2024-07-16", to: "2024-07-25" });
  });
  it("is empty without a year directly before", () => {
    expect(previousYearPeriod(years, "2024-07-16", "2025-07-16", "2024-07-16", "2025-07-16")).toBeNull();
  });
  it("keeps a line that only has an amount last year", () => {
    const row = (visible: boolean) => [{ code: "A", visible, children: [] }];
    expect(showComparativeRows(row(false), row(true))[0].visible).toBe(true);
  });
});
