import { describe, expect, it } from "vitest";
import { combineLedger, combineValuation } from "../server/services/stockCombined";

const move = (branch: number, date: string, qty: string, value: string) => ({
  key: `m:${branch}${date}`, kind: "MOVEMENT", date, productId: 1, code: "P1", locationId: null, batchNo: null,
  qty, openQty: "0", balanceQty: qty, value, balanceValue: value,
}) as any;

describe("stock reports over several branches", () => {
  it("rebuilds the running balance in date order across branches", () => {
    const part = (rows: any[]) => ({ from: "2026-01-01", to: "2026-01-31", valued: true, rows });
    const out = combineLedger([part([move(1, "2026-01-02", "10", "100"), move(1, "2026-01-09", "-4", "-40")]), part([move(2, "2026-01-05", "5", "60")])]);
    expect(out.rows.map((r) => Number(r.balanceQty))).toEqual([10, 15, 11]);
    expect(out.rows.map((r) => Number(r.balanceValue))).toEqual([100, 160, 120]);
  });
  it("adds quantity and value per product and works out the combined rate", () => {
    const part = (qty: string, value: string) => ({ asOf: null, totalValue: value, rows: [{ productId: 1, code: "P1", qty, value, rate: "0", missingCost: false, negative: false, buckets: [] }] }) as any;
    const [row] = combineValuation([part("10", "100"), part("30", "600")]).rows;
    expect([Number(row.qty), Number(row.value), Number(row.rate)]).toEqual([40, 700, 17.5]);
  });
});
