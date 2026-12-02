import { sql } from "drizzle-orm";
import { check, date, index, integer, pgTable, serial, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { createdAt, money, updatedAt } from "./_helpers";
import { branch, company, fiscalYear, user } from "./core";
import { generalLedger } from "./accounting";

export const bankReconciliation = pgTable(
  "BankReconciliation",
  {
    id: serial().primaryKey(),
    companyId: integer().notNull().references(() => company.id, { onDelete: "restrict" }),
    branchId: integer().notNull().references(() => branch.id, { onDelete: "restrict" }),
    fiscalYearId: integer().notNull().references(() => fiscalYear.id, { onDelete: "restrict" }),
    fiscalYear: varchar({ length: 15 }).notNull(),
    generalLedgerId: integer().notNull().references(() => generalLedger.id, { onDelete: "restrict" }),
    statementDate: date({ mode: "date" }).notNull(),
    // Balances are retained snapshots. All values are numeric(18,6); calculations happen in PostgreSQL numeric.
    beginningBalance: money().notNull(),
    adjustedBalance: money().notNull(),
    statementEndingBalance: money().notNull(),
    difference: money().notNull(),
    status: varchar({ length: 16 }).notNull().default("IN_PROGRESS"),
    createdBy: integer().references(() => user.id, { onDelete: "set null" }),
    updatedBy: integer().references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("BankReconciliation_scope_statementDate_key").on(t.companyId, t.branchId, t.fiscalYearId, t.generalLedgerId, t.statementDate),
    index("BankReconciliation_scope_status_date_idx").on(t.companyId, t.branchId, t.fiscalYearId, t.generalLedgerId, t.status, t.statementDate),
    check("BankReconciliation_status_check", sql`${t.status} in ('IN_PROGRESS','RECONCILED')`),
  ],
);

export const bankReconciliationMatch = pgTable(
  "BankReconciliationMatch",
  {
    id: serial().primaryKey(),
    bankReconciliationId: integer().notNull().references(() => bankReconciliation.id, { onDelete: "cascade" }),
    sourceType: varchar({ length: 16 }).notNull(),
    // Polymorphic source id: membership is validated in the API and guarded by a database trigger in the migration.
    sourceLineId: integer().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("BankReconciliationMatch_source_key").on(t.sourceType, t.sourceLineId),
    uniqueIndex("BankReconciliationMatch_session_source_key").on(t.bankReconciliationId, t.sourceType, t.sourceLineId),
    index("BankReconciliationMatch_session_idx").on(t.bankReconciliationId),
    check("BankReconciliationMatch_sourceType_check", sql`${t.sourceType} in ('JOURNAL','CASH_BANK')`),
  ],
);
