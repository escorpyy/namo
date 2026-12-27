import { sql } from "drizzle-orm";
import { type AnyPgColumn, boolean, check, date, index, integer, jsonb, pgTable, serial, timestamp, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { createdAt, money, updatedAt } from "./_helpers";
import { stockAdjustmentDirectionEnum, stockAdjustmentReasonEnum, stockEntryTypeEnum } from "./enums";
import { branch, company, user } from "./core";
import { numberSeries } from "./numberSeries";
import { location, product, productUnit } from "./products";
import { generalLedger } from "./accounting";
import { purchaseBill } from "./purchaseBill";
import { bom } from "./bom";

// ============================================================
// STOCK ENTRY
//
// One document family for the entries that only change quantities. The books are periodic, so nothing is posted to the ledger;
// confirming writes StockMovement rows (source STOCK_ENTRY) and the closing value follows from the stock valuation.
//
//   TRANSFER    moves goods from one location to another inside the branch: OUT at `locationId`, IN at `toLocationId`.
//               `locationId` may be empty (stock that was received with no location), `toLocationId` may not.
//   ISSUE       hands goods out of `locationId` to a person, department or job named in `issuedTo` (required).
//   CONSUMPTION uses goods up inside the business, out of `locationId`; `issuedTo` says for what (optional).
//   ISSUE_RETURN puts back into `locationId` goods an earlier confirmed ISSUE (`issueEntryId`) handed out; never more than was issued and not yet returned.
//   FINISHED_GOODS receives made goods into `locationId` out of one confirmed ISSUE (`issueEntryId`, one receipt per issue). Its cost is worked out at confirm:
//               materials (issued less returned, at the rate each ISSUE line was taken at: `consumedRate`) + the factory costs (StockEntryCost: ledger + amount),
//               spread over the received quantity; the result is written to each line's `unitCost`, which is the receipt cost the valuation uses.
//   ADJUSTMENT  corrects the quantity at `locationId`: `direction` DECREASE takes stock out (damage, expiry, wastage, loss, count shortage),
//               INCREASE puts it in (found goods, count surplus). `reason` says why.
//
//   PHYSICAL    a physical count of `locationId`: `qty` on a line is what was counted (zero allowed), `bookQty` what the books held on the count date.
//               Confirm moves only the difference: surplus in, shortage out.
//
// draft ──confirm──▶ confirmed (stock has moved; the entry is now immutable) ──reverse──▶ reversed (the opposite rows were written).
// Not here on purpose: bills of materials, by-products.
// ============================================================

export const stockEntry = pgTable(
  "StockEntry",
  {
    id: serial().primaryKey(),
    companyId: integer().notNull().references(() => company.id, { onDelete: "restrict" }),
    branchId: integer().notNull().references(() => branch.id, { onDelete: "restrict" }),

    entryType: stockEntryTypeEnum().notNull(),
    entryNumber: varchar({ length: 30 }).notNull(),
    numberSeriesId: integer().references(() => numberSeries.id, { onDelete: "set null" }),
    entryDate: date({ mode: "date" }).notNull(),
    fiscalYear: varchar({ length: 15 }).notNull(),

    locationId: integer().references(() => location.id, { onDelete: "restrict" }),
    toLocationId: integer().references(() => location.id, { onDelete: "restrict" }),
    direction: stockAdjustmentDirectionEnum(),
    reason: stockAdjustmentReasonEnum(),

    issuedTo: varchar({ length: 100 }),
    issueEntryId: integer().references((): AnyPgColumn => stockEntry.id, { onDelete: "restrict" }),
    remarks: varchar({ length: 1024 }),
    // Issue only, optional: the BOM the materials were loaded from and how much of its product is to be made.
    bomId: integer().references(() => bom.id, { onDelete: "restrict" }),
    bomQty: money(),
    // What the BOM asked for when the issue was saved (material -> quantity for bomQty). Later edits of the BOM leave it alone.
    bomPlan: jsonb().$type<{ productId: number; qty: string }[]>(),

    isConfirmed: boolean().notNull().default(false),
    confirmedAt: timestamp({ precision: 3 }),
    confirmedBy: integer().references(() => user.id, { onDelete: "set null" }),
    reversedAt: timestamp({ precision: 3 }),
    reversedBy: integer().references(() => user.id, { onDelete: "set null" }),
    reversalReason: varchar({ length: 255 }),

    createdBy: integer().references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("StockEntry_branchId_fiscalYear_entryNumber_key").on(t.branchId, t.fiscalYear, t.entryNumber),
    index("StockEntry_companyId_idx").on(t.companyId),
    index("StockEntry_branchId_idx").on(t.branchId),
    index("StockEntry_fiscalYear_idx").on(t.fiscalYear),
    index("StockEntry_entryDate_idx").on(t.entryDate),
    index("StockEntry_locationId_idx").on(t.locationId),
    index("StockEntry_toLocationId_idx").on(t.toLocationId),
    index("StockEntry_issueEntryId_idx").on(t.issueEntryId),
    check("StockEntry_confirmed_check", sql`NOT ${t.isConfirmed} OR ${t.confirmedAt} IS NOT NULL`),
    check("StockEntry_reversed_check", sql`${t.reversedAt} IS NULL OR ${t.isConfirmed}`),
    check("StockEntry_type_check", sql`(${t.entryType} = 'TRANSFER' AND ${t.toLocationId} IS NOT NULL AND ${t.locationId} IS DISTINCT FROM ${t.toLocationId} AND ${t.direction} IS NULL AND ${t.reason} IS NULL)
      OR (${t.entryType} = 'ADJUSTMENT' AND ${t.toLocationId} IS NULL AND ${t.direction} IS NOT NULL AND ${t.reason} IS NOT NULL)
      OR (${t.entryType} IN ('ISSUE', 'CONSUMPTION') AND ${t.toLocationId} IS NULL AND ${t.direction} IS NULL AND ${t.reason} IS NULL)
      OR (${t.entryType} IN ('ISSUE_RETURN', 'FINISHED_GOODS') AND ${t.toLocationId} IS NULL AND ${t.direction} IS NULL AND ${t.reason} IS NULL AND ${t.issueEntryId} IS NOT NULL)
      OR (${t.entryType} = 'PHYSICAL' AND ${t.toLocationId} IS NULL AND ${t.direction} IS NULL AND ${t.reason} IS NULL)`),
    check("StockEntry_bom_check", sql`(${t.bomId} IS NULL AND ${t.bomQty} IS NULL) OR (${t.entryType} = 'ISSUE' AND ${t.bomId} IS NOT NULL AND ${t.bomQty} IS NOT NULL AND ${t.bomQty} > 0)`),
    check("StockEntry_issue_link_check", sql`${t.issueEntryId} IS NULL OR ${t.entryType} IN ('ISSUE_RETURN', 'FINISHED_GOODS')`),
    uniqueIndex("StockEntry_one_receipt_per_issue_key").on(t.issueEntryId).where(sql`${t.entryType} = 'FINISHED_GOODS' AND ${t.reversedAt} IS NULL`),
  ],
);

export const stockEntryLine = pgTable(
  "StockEntryLine",
  {
    id: serial().primaryKey(),
    stockEntryId: integer().notNull().references(() => stockEntry.id, { onDelete: "cascade" }),

    lineNumber: integer().notNull(),
    productId: integer().notNull().references(() => product.id, { onDelete: "restrict" }),

    altQty: money(),
    altUnitId: integer().references(() => productUnit.id, { onDelete: "restrict" }),
    qty: money().notNull(),
    unitId: integer().notNull().references(() => productUnit.id, { onDelete: "restrict" }),

    batchNo: varchar({ length: 50 }),
    expiryDate: date({ mode: "date" }),
    // Finished goods only, written at confirm: what one unit of the stock unit cost to make. It is the receipt cost the valuation uses.
    unitCost: money(),
    // Issue only, written at confirm: the cost of one unit of the stock unit the goods were taken at (null when no cost was on record). Not `unitCost`: that marks a receipt.
    consumedRate: money(),
    // Physical count only: the book quantity (stock unit) the count is compared with; written at save and again at confirm.
    bookQty: money(),

    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("StockEntryLine_stockEntryId_lineNumber_key").on(t.stockEntryId, t.lineNumber),
    index("StockEntryLine_productId_idx").on(t.productId),
    index("StockEntryLine_altUnitId_idx").on(t.altUnitId),
    index("StockEntryLine_unitId_idx").on(t.unitId),
    check("StockEntryLine_lineNumber_check", sql`${t.lineNumber} > 0`),
    check("StockEntryLine_qty_check", sql`${t.qty} > 0 OR (${t.bookQty} IS NOT NULL AND ${t.qty} = 0)`),
    check("StockEntryLine_unitCost_check", sql`${t.unitCost} IS NULL OR ${t.unitCost} >= 0`),
    check("StockEntryLine_consumedRate_check", sql`${t.consumedRate} IS NULL OR ${t.consumedRate} >= 0`),
    check("StockEntryLine_alt_pair_check", sql`(${t.altQty} IS NULL) = (${t.altUnitId} IS NULL)`),
  ],
);

// Finished goods receipt only: what it cost to make besides the materials (labour, power, rent of the plant...). One row per charge, against the ledger it belongs to.
export const stockEntryCost = pgTable(
  "StockEntryCost",
  {
    id: serial().primaryKey(),
    stockEntryId: integer().notNull().references(() => stockEntry.id, { onDelete: "cascade" }),
    lineNumber: integer().notNull(),
    generalLedgerId: integer().notNull().references(() => generalLedger.id, { onDelete: "restrict" }),
    // Set when the cost is a service bill (wages, power...) tagged to this receipt: the amount is then the bill's amount without VAT. One bill feeds one active receipt (service rule).
    purchaseBillId: integer().references(() => purchaseBill.id, { onDelete: "restrict" }),
    amount: money().notNull(),
    remarks: varchar({ length: 255 }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("StockEntryCost_stockEntryId_lineNumber_key").on(t.stockEntryId, t.lineNumber),
    index("StockEntryCost_generalLedgerId_idx").on(t.generalLedgerId),
    index("StockEntryCost_purchaseBillId_idx").on(t.purchaseBillId),
    check("StockEntryCost_lineNumber_check", sql`${t.lineNumber} > 0`),
    check("StockEntryCost_amount_check", sql`${t.amount} > 0`),
  ],
);
