-- Cash Book and the VAT ledgers are balance sheet ledgers, so they must accept an opening balance.
-- The GL Setup screen did not offer this checkbox for them, so no user could have switched it off on purpose.
UPDATE "GeneralLedgerSetup" SET "allowOpeningBalance" = true, "updatedAt" = now()
 WHERE "role" IN ('CASH_BOOK','INPUT_VAT','OUTPUT_VAT','IMPORT_INPUT_VAT') AND "allowOpeningBalance" = false;
