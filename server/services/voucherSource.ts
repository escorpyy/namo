import { sql, type SQL } from "drizzle-orm";
import type { VoucherType } from "../../shared/dayBook";

// WHO MADE A JOURNAL VOUCHER. Sales, purchases, returns, financial notes, cost assessments and the year-end close all post into "JournalVoucher".
// This is the ONE list of those owners: the Journal Voucher screen (shows and changes only vouchers with no owner) and the Day Book
// (shows every voucher with its type) both read it. A new module that writes vouchers must be added here.
//
// `vid` is the SQL for the voucher's id; it must be qualified (a bare "id" would mean a sub-select's own table).
// The result is a sub-select with columns type, label, screen, "docId": one row for an owned voucher, none for a manual journal.
export type VoucherSource = { type: VoucherType; label: string; screen: string; docId: number };

export const voucherSourceSql = (vid: SQL): SQL => sql`(
  select 'SALES'::text as type, 'Sales invoice ' || s."invoiceNumber" as label, 'sales-invoices'::text as screen, s.id as "docId"
    from "SalesInvoice" s where s."journalVoucherId" = ${vid}
  union all
  select case when b."returnOfBillId" is null then 'PURCHASE' else 'PURCHASE_RETURN' end,
         case when b."returnOfBillId" is null then 'Purchase bill ' else 'Purchase return ' end || b."invoiceNumber", 'purchase-bills', b.id
    from "PurchaseBill" b where b."journalVoucherId" = ${vid}
  union all
  select 'COST_ASSESSMENT', 'Import cost assessment ' || a."assessmentNumber", 'purchase-import-assessments', a.id
    from "PurchaseImportAssessment" a where a."journalVoucherId" = ${vid} or a."reversalVoucherId" = ${vid}
  union all
  select case when n.kind = 'SALES' then 'SALES_RETURN' else 'PURCHASE_RETURN' end,
         case when n.kind = 'SALES' then 'Sales return ' else 'Purchase return ' end || n."noteNumber",
         case when n.kind = 'SALES' then 'sales-returns' else 'purchase-returns' end, n.id
    from "ReturnNote" n where n."journalVoucherId" = ${vid} or n."reversalVoucherId" = ${vid}
  union all
  select case when n.kind = 'CREDIT' then 'CREDIT_NOTE' else 'DEBIT_NOTE' end,
         case when n.kind = 'CREDIT' then 'Credit note ' else 'Debit note ' end || n."noteNumber",
         case when n.kind = 'CREDIT' then 'credit-note' else 'debit-note' end, n.id
    from "FinancialNote" n where n."journalVoucherId" = ${vid}
       or n."journalVoucherId" = (select o."reversalOfId" from "JournalVoucher" o where o.id = ${vid})
  union all
  -- the closing voucher itself, and the voucher that reversed it when the year was reopened
  select 'YEAR_END', 'Year-end close ' || f.code, 'journal', ${vid}
    from "FiscalYearCloseVoucher" cv
    join "FiscalYearClose" c on c.id = cv."fiscalYearCloseId" join "FiscalYear" f on f.id = c."fiscalYearId"
   where cv."journalVoucherId" = ${vid}
      or cv."journalVoucherId" = (select o."reversalOfId" from "JournalVoucher" o where o.id = ${vid})
  union all
  select 'DEPRECIATION', 'Depreciation run (Fixed Asset Register)', 'fixed-assets', r.id
    from "DepreciationRun" r where r."voucherId" = ${vid} or r."reversalVoucherId" = ${vid}
)`
