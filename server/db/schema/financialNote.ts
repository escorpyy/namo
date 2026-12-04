import { sql } from "drizzle-orm";
import { check, date, index, integer, pgTable, serial, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { createdAt, money } from "./_helpers";
import { branch, company, user } from "./core";
import { generalLedger, subLedger } from "./accounting";
import { journalVoucher } from "./vouchers";

// Financial adjustments only. Goods returns have their own ReturnNote / PurchaseBill workflows.
// A credit note reduces a customer's receivable; a debit note reduces a supplier's payable.
// The balanced journal voucher is immutable after posting and is reversed instead of edited.
export const financialNote = pgTable(
  "FinancialNote",
  {
    id: serial().primaryKey(),
    companyId: integer().notNull().references(() => company.id, { onDelete: "restrict" }),
    branchId: integer().notNull().references(() => branch.id, { onDelete: "restrict" }),
    kind: varchar({ length: 8 }).notNull(), // CREDIT | DEBIT
    noteNumber: varchar({ length: 30 }).notNull(),
    noteDate: date({ mode: "date" }).notNull(),
    fiscalYear: varchar({ length: 15 }).notNull(),
    partyGLId: integer().notNull().references(() => generalLedger.id, { onDelete: "restrict" }),
    subLedgerId: integer().references(() => subLedger.id, { onDelete: "restrict" }),
    partyReferenceNo: varchar({ length: 40 }),
    reason: varchar({ length: 200 }).notNull(),
    totalAmount: money().notNull(),
    journalVoucherId: integer().notNull().references(() => journalVoucher.id, { onDelete: "restrict" }),
    createdBy: integer().references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("FinancialNote_number_key").on(t.branchId, t.fiscalYear, t.kind, t.noteNumber),
    uniqueIndex("FinancialNote_journalVoucher_key").on(t.journalVoucherId),
    index("FinancialNote_companyId_idx").on(t.companyId),
    index("FinancialNote_partyGLId_idx").on(t.partyGLId),
    check("FinancialNote_kind_check", sql`${t.kind} IN ('CREDIT', 'DEBIT')`),
    check("FinancialNote_total_check", sql`${t.totalAmount} > 0`),
  ],
);
