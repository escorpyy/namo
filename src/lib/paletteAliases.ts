// Short codes typed in the Ctrl+K palette. Transactions use two letters, Master screens three (ending in "m"). Other sections follow later.
// Each code is unique (tests/paletteAliases.test.ts checks this); a code typed exactly puts its screen first.
export const PALETTE_ALIASES: Record<string, string> = {
  // Transactions
  "cash-bank": "cb", journal: "jv", "purchase-orders": "po", "purchase-challans": "pc", "purchase-bills": "pi",
  "purchase-import-assessments": "ca", "purchase-returns": "pr", "sales-challans": "sc", "sales-invoices": "si",
  "sales-returns": "sr", "debit-note": "dn", "credit-note": "cn",
  // Master: three letters, always ending in "m" for Master
  "account-groups": "agm", "account-sub-groups": "asm", "general-ledger": "glm", "sub-ledger": "slm", "opening-balance": "obm",
  "opening-bills": "bim", party: "pam", areas: "arm", "sub-areas": "sam", agents: "atm", products: "prm", "product-groups": "pgm",
  "product-sub-groups": "psm", "product-units": "unm", "stock-categories": "scm", locations: "lom", "purchase-terms": "ptm",
  "sales-terms": "stm", narrations: "nam", "fiscal-years": "fym",
};
