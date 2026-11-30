import { sql } from "drizzle-orm";
import { check, date, index, integer, pgTable, serial, timestamp, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { createdAt, money } from "./_helpers";
import { branch, company, user } from "./core";
import { generalLedger, subLedger } from "./accounting";
import { agent } from "./parties";
import { location, product, productUnit } from "./products";
import { journalVoucher } from "./vouchers";
import { salesInvoice, salesInvoiceLine } from "./salesInvoice";

// RETURN NOTES: a sales return (credit note), against an invoice or without one, and a purchase return WITHOUT a bill (very old goods, or goods
// from before this system). A purchase return against a bill is a PurchaseBill with returnOfBillId (services/purchase/purchaseReturn.ts).
// A note is posted the moment it is made and is never edited; a wrong one is reversed (reversedAt + reversalVoucherId).
export const returnNote = pgTable(
  "ReturnNote",
  {
    id: serial().primaryKey(),
    companyId: integer().notNull().references(() => company.id, { onDelete: "restrict" }),
    branchId: integer().notNull().references(() => branch.id, { onDelete: "restrict" }),
    kind: varchar({ length: 8 }).notNull(), // SALES | PURCHASE
    noteNumber: varchar({ length: 30 }).notNull(),
    noteDate: date({ mode: "date" }).notNull(),
    fiscalYear: varchar({ length: 15 }).notNull(),
    partyGLId: integer().notNull().references(() => generalLedger.id, { onDelete: "restrict" }),
    subLedgerId: integer().references(() => subLedger.id, { onDelete: "restrict" }),
    agentId: integer().references(() => agent.id, { onDelete: "set null" }),
    salesInvoiceId: integer().references(() => salesInvoice.id, { onDelete: "restrict" }), // null = without a bill
    referenceNo: varchar({ length: 40 }), // the old bill number, when there is no bill here
    referenceDate: date({ mode: "date" }),
    partyNoteNo: varchar({ length: 30 }), // the customer's debit note / vendor's credit note
    reason: varchar({ length: 200 }),
    basicAmount: money().notNull(),
    termAmount: money().notNull(),
    totalAmount: money().notNull(),
    journalVoucherId: integer().notNull().references(() => journalVoucher.id, { onDelete: "restrict" }),
    reversalVoucherId: integer().references(() => journalVoucher.id, { onDelete: "restrict" }),
    reversedAt: timestamp({ precision: 3 }),
    createdBy: integer().references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("ReturnNote_number_key").on(t.branchId, t.fiscalYear, t.kind, t.noteNumber),
    index("ReturnNote_companyId_idx").on(t.companyId),
    index("ReturnNote_salesInvoiceId_idx").on(t.salesInvoiceId),
    index("ReturnNote_journalVoucherId_idx").on(t.journalVoucherId),
    check("ReturnNote_kind_check", sql`${t.kind} IN ('SALES', 'PURCHASE')`),
    check("ReturnNote_invoice_check", sql`${t.salesInvoiceId} IS NULL OR ${t.kind} = 'SALES'`),
    check("ReturnNote_total_check", sql`${t.totalAmount} > 0`),
    check("ReturnNote_reversal_check", sql`(${t.reversedAt} IS NULL) = (${t.reversalVoucherId} IS NULL)`),
  ],
);

export const returnNoteLine = pgTable(
  "ReturnNoteLine",
  {
    id: serial().primaryKey(),
    returnNoteId: integer().notNull().references(() => returnNote.id, { onDelete: "cascade" }),
    lineNumber: integer().notNull(),
    productId: integer().notNull().references(() => product.id, { onDelete: "restrict" }),
    unitId: integer().notNull().references(() => productUnit.id, { onDelete: "restrict" }),
    qty: money().notNull(),
    rate: money().notNull(),
    basicAmount: money().notNull(),
    locationId: integer().references(() => location.id, { onDelete: "restrict" }),
    batchNo: varchar({ length: 50 }),
    expiryDate: date({ mode: "date" }),
    salesInvoiceLineId: integer().references(() => salesInvoiceLine.id, { onDelete: "restrict" }),
  },
  (t) => [
    uniqueIndex("ReturnNoteLine_number_key").on(t.returnNoteId, t.lineNumber),
    index("ReturnNoteLine_salesInvoiceLineId_idx").on(t.salesInvoiceLineId),
    check("ReturnNoteLine_amounts_check", sql`${t.qty} > 0 AND ${t.rate} >= 0 AND ${t.basicAmount} >= 0`),
  ],
);

export const returnNoteTerm = pgTable(
  "ReturnNoteTerm",
  {
    id: serial().primaryKey(),
    returnNoteId: integer().notNull().references(() => returnNote.id, { onDelete: "cascade" }),
    returnNoteLineId: integer().references(() => returnNoteLine.id, { onDelete: "cascade" }), // a line's own term
    termName: varchar({ length: 100 }).notNull(),
    sequence: integer().notNull(),
    nature: varchar({ length: 10 }).notNull(), // ADDITIVE | DEDUCTIVE
    generalLedgerId: integer().notNull().references(() => generalLedger.id, { onDelete: "restrict" }),
    rate: money(), // null = a fixed amount
    amount: money().notNull(),
  },
  (t) => [
    index("ReturnNoteTerm_returnNoteId_idx").on(t.returnNoteId),
    check("ReturnNoteTerm_nature_check", sql`${t.nature} IN ('ADDITIVE', 'DEDUCTIVE')`),
  ],
);
