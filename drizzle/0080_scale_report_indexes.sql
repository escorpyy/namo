-- Bounded report and search paths: company/fiscal-year/date are the leading filters.
-- Keep these indexes narrow and composable; heavy summary tables are intentionally deferred until the screen set stabilises.
CREATE INDEX IF NOT EXISTS "JournalVoucher_branchId_fiscalYear_voucherDate_id_idx"
  ON "JournalVoucher" ("branchId", "fiscalYear", "voucherDate", id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "CashBankVoucher_branchId_fiscalYear_voucherDate_id_idx"
  ON "CashBankVoucher" ("branchId", "fiscalYear", "voucherDate", id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "JournalVoucherLine_generalLedgerId_journalVoucherId_idx"
  ON "JournalVoucherLine" ("generalLedgerId", "journalVoucherId");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "CashBankVoucherLine_generalLedgerId_cashBankVoucherId_idx"
  ON "CashBankVoucherLine" ("generalLedgerId", "cashBankVoucherId");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "PurchaseBill_branchId_fiscalYear_invoiceDate_id_idx"
  ON "PurchaseBill" ("branchId", "fiscalYear", "invoiceDate", id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "PurchaseBill_companyId_vendorGLId_idx"
  ON "PurchaseBill" ("companyId", "vendorGLId");
