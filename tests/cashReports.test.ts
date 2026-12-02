import { describe, expect, it } from "vitest";
import { summarizeCashLedgers } from "../src/lib/cashReports";

describe("cash report totals", () => {
  it("sums opening balances, receipts, payments, and closings exactly in paisa", () => {
    const totals = summarizeCashLedgers([
      { opening: "1000.10", debit: "200.25", credit: "50.05", closing: "1150.30" },
      { opening: "-25.00", debit: "10.10", credit: "35.20", closing: "-50.10" },
    ]);
    expect(totals).toEqual({ opening: 97510n, receipts: 21035n, payments: 8525n, closing: 110020n });
    expect(totals.opening + totals.receipts - totals.payments).toBe(totals.closing);
  });

  it("returns zero totals for an empty set of cash accounts", () => {
    expect(summarizeCashLedgers([])).toEqual({ opening: 0n, receipts: 0n, payments: 0n, closing: 0n });
  });
});
