// What a group, subgroup or ledger means on the cash flow statement. Blank = inherit, then fall back to the name rules.
export const BALANCE_CLASSES = ["WORKING_CAPITAL", "INVESTING", "FINANCING"] as const;
export const CASH_FLOW_CLASSES = [...BALANCE_CLASSES, "ORDINARY", "DEPRECIATION", "INTEREST_PAID", "INVESTMENT_INCOME"] as const;
export type CashFlowClass = (typeof CASH_FLOW_CLASSES)[number];

export const CASH_FLOW_LABELS: Record<CashFlowClass, string> = {
  WORKING_CAPITAL: "Working capital", INVESTING: "Investing", FINANCING: "Financing", ORDINARY: "Ordinary income / expense",
  DEPRECIATION: "Depreciation / amortisation", INTEREST_PAID: "Interest paid", INVESTMENT_INCOME: "Interest and dividend income",
};

/** The classes that make sense for an account type. Equity is always financing, so it has nothing to choose. */
export function classesFor(type: string): CashFlowClass[] {
  if (type === "ASSET") return ["WORKING_CAPITAL", "INVESTING"];
  if (type === "LIABILITY") return ["WORKING_CAPITAL", "FINANCING"];
  if (type === "EXPENSE") return ["ORDINARY", "DEPRECIATION", "INTEREST_PAID"];
  if (type === "REVENUE") return ["ORDINARY", "INVESTMENT_INCOME"];
  return [];
}
