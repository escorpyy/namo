// Short codes typed in the Ctrl+K palette. Transactions use two letters, Master screens three (ending in "m"), and reports use an `r` initial.
// Each code is unique (tests/paletteAliases.test.ts checks this); a code typed exactly puts its screen first.
export const PALETTE_ALIASES: Record<string, string> = {
  // Transactions
  "cash-bank": "cb", journal: "jv", "purchase-orders": "po", "purchase-challans": "pc", "purchase-bills": "pi",
  "purchase-import-assessments": "ca", "purchase-returns": "pr", "sales-challans": "sc", "sales-invoices": "si",
  "sales-returns": "sr", "debit-note": "dn", "credit-note": "cn",
  // Reports: every report shortcut starts with `r`, so typing `r` narrows the palette to reports.
  "rpt-day-book": "rdb", "rpt-vat": "rvat", "rpt-cash": "rcash", "rpt-bank": "rbank", "rpt-journal": "rjvr",
  "rpt-purchase": "rpur", "rpt-purchase-return": "rpurr", "rpt-sales": "rsal", "rpt-sales-return": "rsalr",
  "rpt-debit-note": "rdn", "rpt-credit-note": "rcn", "rpt-receipt-payment": "rrp", "rpt-outstanding": "rout", "rpt-ageing": "rage",
  "inv-stock-ledger": "rsl", "inv-stock-summary": "rss", "inv-stock-movement": "rsm", "inv-stock-valuation": "rsv", "inv-stock-aging": "rsa", "inv-slow-fast-moving": "rsf", "inv-stock-adjustment-report": "rsj", "inv-bom-actual": "rba",
  "fs-ledgers": "rgl", "fs-trial-balance": "rtb", "fs-profit-loss": "rpl", "fs-balance-sheet": "rbs", "fs-cash-flow": "rcf", "fs-owners-equity": "roe", "fs-statement-templates": "rst",
  "nfrs-sme-reporting": "rnsm", "nfrs-sme-trial-balance": "rnstb", "nfrs-sme-profit-loss": "rnspl",
  "nfrs-sme-balance-sheet": "rnsbs", "nfrs-sme-changes-equity": "rnsce", "nfrs-sme-cash-flow": "rnscf",
  // Master: three letters, always ending in "m" for Master
  "account-groups": "agm", "account-sub-groups": "asm", "general-ledger": "glm", "sub-ledger": "slm", "opening-balance": "obm",
  "opening-bills": "bim", party: "pam", areas: "arm", "sub-areas": "sam", agents: "atm", products: "prm", "product-groups": "pgm",
  "product-sub-groups": "psm", "product-units": "unm", "stock-categories": "scm", locations: "lom", "purchase-terms": "ptm",
  "sales-terms": "stm", narrations: "nam", "fiscal-years": "fym",
};
