export const VOUCHER_TYPES = ["SALES", "SALES_RETURN", "PURCHASE", "PURCHASE_RETURN", "CASH_BANK", "JOURNAL", "COST_ASSESSMENT", "CREDIT_NOTE", "DEBIT_NOTE", "YEAR_END", "DEPRECIATION"] as const;
export type VoucherType = (typeof VOUCHER_TYPES)[number];

export const VOUCHER_TYPE_LABELS: Record<VoucherType, string> = {
  SALES: "Sales", SALES_RETURN: "Sales return", PURCHASE: "Purchase", PURCHASE_RETURN: "Purchase return",
  CASH_BANK: "Cash / bank", JOURNAL: "Journal", COST_ASSESSMENT: "Cost assessment", CREDIT_NOTE: "Credit note", DEBIT_NOTE: "Debit note", YEAR_END: "Year-end close", DEPRECIATION: "Depreciation",
};

export const DAY_BOOK_STATUSES = ["POSTED", "DRAFT", "ALL"] as const;
export type DayBookStatus = (typeof DAY_BOOK_STATUSES)[number];

export type DayBookRow = {
  type: VoucherType; voucherId: number; date: string; voucherNumber: string; sourceLabel: string; remarks: string | null;
  amount: string; posted: boolean; isReversal: boolean; isReversed: boolean;
  screen: string; docId: number; // where the record behind the line opens
};
export type DayBookResult = {
  rows: DayBookRow[]; total: number; amount: string; page: number; pageSize: number;
  types: { type: VoucherType; count: number; amount: string }[]; // for the period, status and search, whatever type is chosen
};
