import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, pgTable, serial, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { createdAt, money, updatedAt } from "./_helpers";
import { branch, company, user } from "./core";
import { generalLedger } from "./accounting";
import { agent, party } from "./parties";
import { cashBankVoucher } from "./vouchers";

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
    // The voucher number kept for this cheque: its first Cash / Bank Voucher takes it.
    voucherNumber: varchar({ length: 30 }).notNull().default(""),
    // The Cash / Bank Voucher this register made when the cheque cleared.
    voucherId: integer().references(() => cashBankVoucher.id, { onDelete: "set null" }),
    followUp: varchar({ length: 100 }).notNull().default(""), // the party's last reply
    nextFollowUpDate: date({ mode: "string" }),
    createdBy: integer().references(() => user.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // A leaf of our own cheque book is used once, even if cancelled.
    uniqueIndex("Cheque_issued_number_key").on(t.companyId, t.bankLedgerId, t.chequeNumber).where(sql`${t.direction} = 'ISSUED'`),
    uniqueIndex("Cheque_received_number_key").on(t.companyId, t.partyId, t.drawerBank, t.chequeNumber)
      .where(sql`${t.direction} = 'RECEIVED' and ${t.status} <> 'CANCELLED'`),
    uniqueIndex("Cheque_voucher_number_key").on(t.branchId, t.voucherNumber).where(sql`${t.voucherNumber} <> ''`),
    index("Cheque_register_idx").on(t.companyId, t.branchId, t.direction, t.status, t.chequeDate),
    check("Cheque_direction_check", sql`${t.direction} in ('RECEIVED','ISSUED')`),
    check("Cheque_status_check", sql`${t.status} in ('PENDING','DEPOSITED','PARTIAL','CLEARED','BOUNCED','RETURNED','CANCELLED')`),
    check("Cheque_issuer_type_check", sql`${t.issuerType} in ('','I','F')`),
    check("Cheque_instrument_check", sql`${t.instrument} in ('CHEQUE','IPS')`),
    check("Cheque_fee_check", sql`${t.fee} >= 0`),
    check("Cheque_amount_check", sql`${t.amount} > 0`),
    check("Cheque_issued_bank_check", sql`${t.direction} <> 'ISSUED' or ${t.bankLedgerId} is not null`),
  ],
);

// One row per voucher posted against a cheque: a part payment or the final clearing.
export const chequePayment = pgTable(
  "ChequePayment",
  {
    id: serial().primaryKey(),
    chequeId: integer().notNull().references(() => cheque.id, { onDelete: "cascade" }),
    voucherId: integer().notNull().references(() => cashBankVoucher.id, { onDelete: "cascade" }),
    amount: money().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("ChequePayment_cheque_idx").on(t.chequeId), check("ChequePayment_amount_check", sql`${t.amount} > 0`)],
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

// Cheque masters. All share code + isActive so the generic master screen can carry them.
const base = () => ({
  id: serial().primaryKey(),
  companyId: integer().notNull().references(() => company.id, { onDelete: "restrict" }),
  code: varchar({ length: 10 }).notNull(),
  isActive: boolean().notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const partyBank = pgTable("PartyBank", {
  ...base(),
  partyId: integer().notNull().references(() => party.id, { onDelete: "restrict" }),
  bankName: varchar({ length: 50 }).notNull(),
  accountNumber: varchar({ length: 30 }),
  accountName: varchar({ length: 100 }),
  holderType: varchar({ length: 1 }),
}, (t) => [uniqueIndex("PartyBank_companyId_code_key").on(t.companyId, t.code)]);

export const chequeBook = pgTable("ChequeBook", {
  ...base(),
  bankLedgerId: integer().notNull().references(() => generalLedger.id, { onDelete: "restrict" }),
  startNo: varchar({ length: 15 }).notNull(),
  endNo: varchar({ length: 15 }).notNull(),
}, (t) => [
  uniqueIndex("ChequeBook_companyId_code_key").on(t.companyId, t.code),
  check("ChequeBook_range_check", sql`case when ${t.startNo} ~ '^[0-9]+$' and ${t.endNo} ~ '^[0-9]+$' then ${t.endNo}::bigint >= ${t.startNo}::bigint else false end`),
]);

export const bankSetting = pgTable("BankSetting", {
  ...base(),
  bankLedgerId: integer().notNull().references(() => generalLedger.id, { onDelete: "restrict" }),
  minimumBalance: money(),
  ipsCharge: money(),
  feeLedgerId: integer().references(() => generalLedger.id, { onDelete: "restrict" }), // where a cheque / IPS fee is booked
}, (t) => [
  uniqueIndex("BankSetting_companyId_code_key").on(t.companyId, t.code),
  uniqueIndex("BankSetting_companyId_bankLedgerId_key").on(t.companyId, t.bankLedgerId),
]);

export const bounceReason = pgTable("BounceReason", { ...base(), name: varchar({ length: 100 }).notNull() },
  (t) => [uniqueIndex("BounceReason_companyId_code_key").on(t.companyId, t.code), uniqueIndex("BounceReason_companyId_name_key").on(t.companyId, t.name)]);
export const followUpResponse = pgTable("FollowUpResponse", { ...base(), name: varchar({ length: 100 }).notNull() },
  (t) => [uniqueIndex("FollowUpResponse_companyId_code_key").on(t.companyId, t.code), uniqueIndex("FollowUpResponse_companyId_name_key").on(t.companyId, t.name)]);
export const messageTemplate = pgTable("MessageTemplate", { ...base(), name: varchar({ length: 100 }).notNull(), message: varchar({ length: 1000 }).notNull() },
  (t) => [uniqueIndex("MessageTemplate_companyId_code_key").on(t.companyId, t.code), uniqueIndex("MessageTemplate_companyId_name_key").on(t.companyId, t.name)]);
