import { sql } from "drizzle-orm";
import { check, date, index, integer, pgTable, serial, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { createdAt, money, updatedAt } from "./_helpers";
import { branch, company, user } from "./core";
import { generalLedger } from "./accounting";
import { agent, party } from "./parties";

// Not tied to a fiscal year: a post-dated cheque often crosses the year end.
export const cheque = pgTable(
  "Cheque",
  {
    id: serial().primaryKey(),
    companyId: integer().notNull().references(() => company.id, { onDelete: "restrict" }),
    branchId: integer().notNull().references(() => branch.id, { onDelete: "restrict" }),
    direction: varchar({ length: 8 }).notNull(),
    partyId: integer().notNull().references(() => party.id, { onDelete: "restrict" }),
    // Our bank: required for an issued cheque; for a received one, where it was deposited.
    bankLedgerId: integer().references(() => generalLedger.id, { onDelete: "restrict" }),
    drawerBank: varchar({ length: 50 }).notNull().default(""), // the other side's bank (received cheques)
    chequeNumber: varchar({ length: 30 }).notNull(),
    chequeDate: date({ mode: "string" }).notNull(),
    amount: money().notNull(),
    status: varchar({ length: 10 }).notNull().default("PENDING"),
    statusDate: date({ mode: "string" }).notNull(),
    remarks: varchar({ length: 200 }).notNull().default(""),
    refNo: varchar({ length: 30 }).notNull().default(""),
    issuerName: varchar({ length: 100 }).notNull().default(""), // name written on the cheque, when not the party's
    issuerType: varchar({ length: 1 }).notNull().default(""), // I = individual, F = firm
    agentId: integer().references(() => agent.id, { onDelete: "set null" }),
    instrument: varchar({ length: 6 }).notNull().default("CHEQUE"),
    fee: money().notNull().default("0"),
    createdBy: integer().references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // A leaf of our own cheque book is used once, even if cancelled.
    uniqueIndex("Cheque_issued_number_key").on(t.companyId, t.bankLedgerId, t.chequeNumber).where(sql`${t.direction} = 'ISSUED'`),
    uniqueIndex("Cheque_received_number_key").on(t.companyId, t.partyId, t.drawerBank, t.chequeNumber)
      .where(sql`${t.direction} = 'RECEIVED' and ${t.status} <> 'CANCELLED'`),
    index("Cheque_register_idx").on(t.companyId, t.branchId, t.direction, t.status, t.chequeDate),
    check("Cheque_direction_check", sql`${t.direction} in ('RECEIVED','ISSUED')`),
    check("Cheque_status_check", sql`${t.status} in ('PENDING','DEPOSITED','CLEARED','BOUNCED','RETURNED','CANCELLED')`),
    check("Cheque_issuer_type_check", sql`${t.issuerType} in ('','I','F')`),
    check("Cheque_instrument_check", sql`${t.instrument} in ('CHEQUE','IPS')`),
    check("Cheque_fee_check", sql`${t.fee} >= 0`),
    check("Cheque_amount_check", sql`${t.amount} > 0`),
    check("Cheque_issued_bank_check", sql`${t.direction} <> 'ISSUED' or ${t.bankLedgerId} is not null`),
  ],
);

export const chequeEvent = pgTable(
  "ChequeEvent",
  {
    id: serial().primaryKey(),
    chequeId: integer().notNull().references(() => cheque.id, { onDelete: "cascade" }),
    status: varchar({ length: 10 }).notNull(),
    eventDate: date({ mode: "string" }).notNull(),
    note: varchar({ length: 200 }).notNull().default(""),
    createdBy: integer().references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("ChequeEvent_cheque_idx").on(t.chequeId)],
);
