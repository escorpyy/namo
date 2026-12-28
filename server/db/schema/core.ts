import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";
import { createdAt, updatedAt } from "./_helpers";
import {
  auditActionEnum,
  businessTypeEnum,
  calendarPreferenceEnum,
  companyRoleEnum,
} from "./enums";

// ============================================================
// COMPANY — top level of the header switcher:
// Company -> Branch -> Fiscal Year. Each row is one legal entity.
// ============================================================

export const company = pgTable(
  "Company",
  {
    id: serial().primaryKey(),
    code: varchar({ length: 15 }).notNull(), // short slug used in the switcher
    name: varchar({ length: 200 }).notNull(), // trade/display name
    legalName: varchar({ length: 200 }), // full registered name
    businessType: businessTypeEnum().notNull().default("OTHER"),

    registrationNo: varchar({ length: 50 }),
    panNo: varchar({ length: 25 }),
    vatNo: varchar({ length: 25 }),
    isVatRegistered: boolean().notNull().default(false),
    taxOfficeName: varchar({ length: 100 }),

    address: varchar({ length: 300 }),
    city: varchar({ length: 50 }),
    district: varchar({ length: 50 }),
    province: varchar({ length: 50 }),
    country: varchar({ length: 50 }).default("Nepal"),
    phone: varchar({ length: 20 }),
    email: varchar({ length: 255 }),
    website: varchar({ length: 255 }),
    logoUrl: varchar({ length: 500 }),

    baseCurrency: varchar({ length: 3 }).notNull().default("NPR"),
    defaultCalendarPref: calendarPreferenceEnum().notNull().default("BS"),
    // GL Setup: fill the mapped ledgers into new Stock and Bundle products
    autoFillProductGL: boolean().notNull().default(true),

    isActive: boolean().notNull().default(true),
    // In the Trash since this moment (null = a live company). Restorable for 30 days, then erased (server/services/companyTrash.ts).
    deletedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("Company_code_key").on(t.code),
    index("Company_isActive_idx").on(t.isActive),
  ],
);

// ============================================================
// BRANCH — second level of the switcher. Scoped to one Company.
// ============================================================

export const branch = pgTable(
  "Branch",
  {
    id: serial().primaryKey(),
    companyId: integer()
      .notNull()
      .references(() => company.id, { onDelete: "restrict" }),

    code: varchar({ length: 15 }).notNull(),
    name: varchar({ length: 100 }).notNull(),
    isHeadOffice: boolean().notNull().default(false),

    address: varchar({ length: 300 }),
    phone: varchar({ length: 20 }),
    email: varchar({ length: 255 }),

    isActive: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("Branch_companyId_code_key").on(t.companyId, t.code),
    uniqueIndex("Branch_companyId_name_key").on(t.companyId, t.name),
    index("Branch_companyId_idx").on(t.companyId),
    // Only one head office per company. (Prisma couldn't express this; it
    // lived in raw migration SQL. Drizzle can, so it is declared here.)
    uniqueIndex("Branch_companyId_headOffice_key")
      .on(t.companyId)
      .where(sql`${t.isHeadOffice} = true`),
  ],
);

// ============================================================
// USER
// ============================================================

export const user = pgTable(
  "User",
  {
    id: serial().primaryKey(),
    name: varchar({ length: 100 }).notNull(),
    email: varchar({ length: 255 }).notNull(),
    isOwner: boolean().notNull().default(false), // installation owner: every company, and user accounts
    emailVerified: boolean().notNull().default(false), // Better Auth
    image: text(), // Better Auth
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()), // Better Auth
    isActive: boolean().notNull().default(true),
    createdAt: createdAt(),

    // Which side of NepaliDatePicker is the free-typed input. Display only:
    // every date column in the schema is stored as AD regardless.
    calendarPreference: calendarPreferenceEnum().notNull().default("BS"),
  },
  (t) => [uniqueIndex("User_email_key").on(t.email)],
);

// ============================================================
// USER <-> COMPANY ACCESS
// A null branchId means "all branches of that company".
// ============================================================

export const userCompanyAccess = pgTable(
  "UserCompanyAccess",
  {
    id: serial().primaryKey(),
    userId: integer()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    companyId: integer()
      .notNull()
      .references(() => company.id, { onDelete: "cascade" }),
    branchId: integer().references(() => branch.id, { onDelete: "cascade" }),

    role: companyRoleEnum().notNull().default("VIEWER"),
    isActive: boolean().notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("UserCompanyAccess_userId_companyId_branchId_key").on(
      t.userId,
      t.companyId,
      t.branchId,
    ),
    index("UserCompanyAccess_companyId_idx").on(t.companyId),
    index("UserCompanyAccess_branchId_idx").on(t.branchId),
  ],
);

// ============================================================
// FISCAL YEAR
// ============================================================

export const fiscalYear = pgTable(
  "FiscalYear",
  {
    id: serial().primaryKey(),
    companyId: integer()
      .notNull()
      .references(() => company.id, { onDelete: "restrict" }),

    code: varchar({ length: 15 }).notNull(), // "2082/083"

    // AD is the only source of truth; BS is derived at the edges for display.
    startDate: date({ mode: "date" }).notNull(),
    endDate: date({ mode: "date" }).notNull(),

    isCurrent: boolean().notNull().default(false),

    isClosed: boolean().notNull().default(false),
    closedAt: timestamp({ precision: 3 }),
    closedBy: integer().references(() => user.id, { onDelete: "set null" }),

    // One flag locking every OpeningBalance/StockOpeningBalance row for
    // this year at once (see fn_block_locked_ob_edit trigger).
    isOpeningBalanceLocked: boolean().notNull().default(false),
    openingBalanceLockedAt: timestamp({ precision: 3 }),
    openingBalanceLockedBy: integer().references(() => user.id, {
      onDelete: "set null",
    }),

    isActive: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("FiscalYear_companyId_code_key").on(t.companyId, t.code),
    index("FiscalYear_companyId_idx").on(t.companyId),
    index("FiscalYear_companyId_isCurrent_idx").on(t.companyId, t.isCurrent),
    index("FiscalYear_isClosed_idx").on(t.isClosed),
    // Only one CURRENT fiscal year per company. (Was raw migration SQL.)
    uniqueIndex("FiscalYear_companyId_current_key")
      .on(t.companyId)
      .where(sql`${t.isCurrent} = true`),
  ],
);

// ============================================================
// AUDIT LOG (generic, DB-trigger based; ERP-024)
// Written only by the database (namo.audit_row, migration 0008) for the financial tables listed there, and
// append-only: UPDATE, DELETE and TRUNCATE are refused. Callers never insert here.
// companyId is a plain number on purpose, NOT a foreign key: history must outlive the company (and a log that can
// never be edited cannot be set to null when a company goes). changedBy is "no action" for the same reason: a user who
// appears in the log cannot be deleted (deactivate instead).
// ============================================================

export const auditLog = pgTable(
  "AuditLog",
  {
    id: bigserial({ mode: "bigint" }).primaryKey(),
    // Company of the audited row, worked out by the trigger (never supplied by the application).
    companyId: integer().notNull(),
    tableName: varchar({ length: 63 }).notNull(),
    recordId: text().notNull(),
    action: auditActionEnum().notNull(),
    oldData: jsonb(),
    newData: jsonb(),
    // From the per-transaction setting namo.actor_user_id (server/db/audit.ts). Null = no user was supplied.
    changedBy: integer().references(() => user.id, { onDelete: "restrict" }),
    // From the per-transaction setting namo.change_reason. Null = none given.
    reason: text(),
    // ERP-025: true when the change touched a document dated on or before the company lock date, which the database only
    // lets through with the lock override (password checked, reason given). Set by the trigger, never by the application.
    lockOverride: boolean().notNull().default(false),
    changedAt: timestamp({ precision: 3 }).notNull().defaultNow(),
  },
  (t) => [
    index("AuditLog_tableName_recordId_idx").on(t.tableName, t.recordId),
    index("AuditLog_changedAt_idx").on(t.changedAt),
    index("AuditLog_companyId_changedAt_idx").on(t.companyId, t.changedAt),
  ],
);
