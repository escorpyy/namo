import { sql } from "drizzle-orm";
import { check, date, index, integer, pgTable, serial, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { createdAt, money } from "./_helpers";
import { generalLedger } from "./accounting";
import { branch, company, user } from "./core";

// ============================================================
// OPENING BILL
//
// The bill-by-bill detail of what a customer owed (RECEIVABLE) or a vendor was owed (PAYABLE) before the books were kept here.
// It posts nothing: the amount is already in the ledger's OpeningBalance. It exists so that outstanding / ageing can show each
// old bill and receipts / payments can be settled against it. Not tied to a fiscal year: a bill stays open until it is settled.
// ============================================================
export const openingBill = pgTable(
  "OpeningBill",
  {
    id: serial().primaryKey(),
    companyId: integer().notNull().references(() => company.id, { onDelete: "restrict" }),
    branchId: integer().notNull().references(() => branch.id, { onDelete: "restrict" }),
    generalLedgerId: integer().notNull().references(() => generalLedger.id, { onDelete: "restrict" }),
    side: varchar({ length: 10 }).notNull(),
    billNumber: varchar({ length: 30 }).notNull(),
    billDate: date({ mode: "string" }).notNull(),
    dueDate: date({ mode: "string" }),
    amount: money().notNull(),
    createdBy: integer().references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("OpeningBill_number_key").on(t.generalLedgerId, t.side, t.billNumber),
    index("OpeningBill_companyId_idx").on(t.companyId),
    check("OpeningBill_side_check", sql`${t.side} IN ('RECEIVABLE', 'PAYABLE')`),
    check("OpeningBill_amount_check", sql`${t.amount} > 0`),
  ],
);
