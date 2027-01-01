import { MASTERS } from "../../shared/masters";

// Screens that work with "All branches". A new report goes here once its request accepts branchId=all.
// Masters and settings belong to the company, so a branch does not matter to them.
const REPORTS = new Set([
  "rpt-day-book", "rpt-cash", "rpt-journal", "rpt-receipt-payment", "rpt-purchase", "rpt-purchase-return", "rpt-sales", "rpt-sales-return",
  "inv-stock-ledger", "inv-stock-summary", "inv-stock-movement", "inv-stock-valuation", "inv-stock-aging", "inv-slow-fast-moving", "inv-stock-adjustment-report",
  "inv-bom-actual", "cheque-received", "cheque-issued", "fixed-assets", "tax-depreciation",
  "rpt-debit-note", "rpt-credit-note", "rpt-vat", "rpt-outstanding", "rpt-ageing",
  "fs-ledgers", "fs-trial-balance", "fs-profit-loss", "fs-balance-sheet", "fs-cash-flow", "fs-owners-equity", "fs-statement-templates",
]);

export const coversAllBranches = (screen: string) =>
  REPORTS.has(screen) || screen.startsWith("nfrs-sme-") || screen.startsWith("set-") || screen in MASTERS;
