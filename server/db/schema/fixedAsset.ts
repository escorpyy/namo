import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, numeric, pgTable, serial, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { createdAt, money, updatedAt } from "./_helpers";
import { branch, company, user } from "./core";
import { generalLedger } from "./accounting";
import { product } from "./products";
import { purchaseBillLine } from "./purchaseBill";
import { journalVoucher } from "./vouchers";

const ledger = () => integer().notNull().references(() => generalLedger.id, { onDelete: "restrict" });

// One physical asset or intangible: the unit the book register depreciates, and what feeds the tax pools.
export const fixedAsset = pgTable(
  "FixedAsset",
  {
    id: serial().primaryKey(),
    companyId: integer().notNull().references(() => company.id, { onDelete: "restrict" }),
    branchId: integer().notNull().references(() => branch.id, { onDelete: "restrict" }),
    code: varchar({ length: 20 }).notNull(),
    name: varchar({ length: 150 }).notNull(),
    pool: varchar({ length: 1 }).notNull(), // Income Tax Act schedule 2 class; E = intangible
    productId: integer().references(() => product.id, { onDelete: "set null" }),
    purchaseBillLineId: integer().references(() => purchaseBillLine.id, { onDelete: "set null" }),
    billQty: money(), // how many of the bill line's units this entry covers
    acquiredDate: date({ mode: "string" }).notNull(),
    startDate: date({ mode: "string" }).notNull(), // book depreciation starts in this month
    cost: money().notNull(),
    salvage: money().notNull().default("0"),
    method: varchar({ length: 18 }).notNull().default("STRAIGHT_LINE"),
    lifeMonths: integer(),
    ratePercent: numeric({ precision: 5, scale: 2 }),
    priorAccumulated: money().notNull().default("0"), // book depreciation charged before this register
    inTaxOpening: boolean().notNull().default(false), // already inside the pool's opening tax base
    assetGLId: ledger(),
    accumulatedGLId: ledger(),
    expenseGLId: ledger(),
    disposedDate: date({ mode: "string" }),
    proceeds: money().notNull().default("0"),
    remarks: varchar({ length: 200 }).notNull().default(""),
    createdBy: integer().references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("FixedAsset_companyId_code_key").on(t.companyId, t.code),
    index("FixedAsset_branch_idx").on(t.companyId, t.branchId, t.pool),
    check("FixedAsset_pool_check", sql`${t.pool} in ('A','B','C','D','E')`),
    check("FixedAsset_method_check", sql`${t.method} in ('STRAIGHT_LINE','WRITTEN_DOWN_VALUE')`),
    check("FixedAsset_amount_check", sql`${t.cost} > 0 and ${t.salvage} >= 0 and ${t.priorAccumulated} >= 0 and ${t.salvage} + ${t.priorAccumulated} <= ${t.cost} and ${t.proceeds} >= 0`),
  ],
);

// What the accountant states about a tax pool in one fiscal year (fy = the BS year it starts in).
export const taxPoolYear = pgTable(
  "TaxPoolYear",
  {
    id: serial().primaryKey(),
    companyId: integer().notNull().references(() => company.id, { onDelete: "restrict" }),
    fy: integer().notNull(),
    pool: varchar({ length: 1 }).notNull(),
    openingBase: money(), // null = carried from the year before
    repair: money().notNull().default("0"),
    emptied: boolean().notNull().default(false),
    extraRate: boolean().notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("TaxPoolYear_companyId_fy_pool_key").on(t.companyId, t.fy, t.pool),
    check("TaxPoolYear_pool_check", sql`${t.pool} in ('A','B','C','D')`),
  ],
);

// One posting of book depreciation up to the end of a month.
export const depreciationRun = pgTable(
  "DepreciationRun",
  {
    id: serial().primaryKey(),
    companyId: integer().notNull().references(() => company.id, { onDelete: "restrict" }),
    branchId: integer().notNull().references(() => branch.id, { onDelete: "restrict" }),
    fy: integer().notNull(),
    month: integer().notNull(), // 1 = Shrawan
    voucherId: integer().notNull().references(() => journalVoucher.id, { onDelete: "cascade" }),
    reversalVoucherId: integer().references(() => journalVoucher.id, { onDelete: "set null" }),
    amount: money().notNull(),
    createdBy: integer().references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("DepreciationRun_branch_idx").on(t.companyId, t.branchId)],
);

export const depreciationRunLine = pgTable(
  "DepreciationRunLine",
  {
    id: serial().primaryKey(),
    runId: integer().notNull().references(() => depreciationRun.id, { onDelete: "cascade" }),
    assetId: integer().notNull().references(() => fixedAsset.id, { onDelete: "restrict" }),
    amount: money().notNull(),
  },
  (t) => [index("DepreciationRunLine_run_idx").on(t.runId), index("DepreciationRunLine_asset_idx").on(t.assetId)],
);
