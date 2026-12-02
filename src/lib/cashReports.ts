import type { LedgerReportSummary } from "../api";
import { minor } from "./ledgerReportLayout";

export type CashLedgerTotals = { opening: bigint; receipts: bigint; payments: bigint; closing: bigint };

/** Aggregate posted cash/bank ledger balances and movements without floating-point rounding. */
export function summarizeCashLedgers(rows: Pick<LedgerReportSummary, "opening" | "debit" | "credit" | "closing">[]): CashLedgerTotals {
  return rows.reduce((sum, row) => ({
    opening: sum.opening + minor(row.opening),
    receipts: sum.receipts + minor(row.debit),
    payments: sum.payments + minor(row.credit),
    closing: sum.closing + minor(row.closing),
  }), { opening: 0n, receipts: 0n, payments: 0n, closing: 0n });
}
