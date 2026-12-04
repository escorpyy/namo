import { describe, expect, it } from "vitest";
import { isStatementAmount, statementAmountText } from "../src/lib/bankReconciliation";

describe("bank reconciliation statement amounts", () => {
  it("serializes signed paisa totals as canonical API decimals without grouping separators", () => {
    expect(statementAmountText(0n)).toBe("0.00");
    expect(statementAmountText(12_345_678n)).toBe("123456.78");
    expect(statementAmountText(-12_345_678n)).toBe("-123456.78");
  });

  it("accepts overdrafts but limits user input to two decimal places", () => {
    expect(isStatementAmount("1250.50")).toBe(true);
    expect(isStatementAmount("-1250.50")).toBe(true);
    expect(isStatementAmount("1250.501")).toBe(false);
    expect(isStatementAmount("1,250.50")).toBe(false);
    expect(isStatementAmount("")).toBe(false);
  });
});
