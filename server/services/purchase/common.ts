import { and, eq, gte, lte, sql } from "drizzle-orm";
import { db, type DB } from "../../db";
import { readAuditContext, restoreAuditContext, setAuditContext } from "../../db/audit";
import * as S from "../../db/schema";
import { HttpError } from "../../routes/_util";
import { BUSINESS_TIME_ZONE, dateInZone } from "../../../shared/businessDate";

// Every service takes an optional `tx`. With none it opens its own transaction (the normal case: all or nothing).
// With one it joins that transaction through a savepoint, so a caller (or a test) can wrap several calls and roll back.
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
// `acknowledge`: the user saw the Entry Control warnings of this request and chose to go on.
export type Opts = { tx?: Tx; acknowledge?: boolean };
// A rule the DATABASE refused (check / trigger / foreign key / unique) becomes a readable 409 instead of a raw exception.
function translate(e: any): never {
  const c = e?.cause ?? e;
  if (c && typeof c.code === "string" && ["23514", "23503", "23505"].includes(c.code)) {
    const unique = c.code === "23505";
    throw new HttpError(409, unique ? `Already exists: ${c.detail ?? c.constraint_name ?? c.message}` : String(c.message));
  }
  throw e;
}
export const inTx = async <T>(tx: Tx | undefined, fn: (tx: Tx) => Promise<T>): Promise<T> => {
  try {
    return await (tx ? tx.transaction(fn) : db.transaction(fn));
  } catch (e) {
    return translate(e);
  }
};

export type Actor = { userId: number | null };

// Same as inTx for a service that WRITES: first tells the database who is acting (and, optionally, why) so the audit trail
// (ERP-024) records it. When the caller passed its own transaction, the caller's user and reason are put back when this call
// returns, so nothing of this call leaks into later writes of that transaction. That matters twice over: a stale user would be
// logged against someone else's change, and a stale reason would satisfy the "reason required" rule for a posted document
// (migration 0009) without anyone having given one. After an error nothing needs restoring: the savepoint is rolled back and
// takes its settings with it (and the transaction is aborted, so no statement could run here anyway).
export const inActorTx = <T>(actor: Actor & { reason?: string | null }, tx: Tx | undefined, fn: (tx: Tx) => Promise<T>): Promise<T> =>
  inTx(tx, async (t) => {
    const outer = tx ? await readAuditContext(t) : null;
    await setAuditContext(t, actor);
    const result = await fn(t);
    if (outer) await restoreAuditContext(t, outer);
    return result;
  });

// ---- dates (stored as plain dates, handled as UTC midnight so no timezone can shift a day) ----
export function parseDate(v: string | Date | null | undefined, field = "date"): Date {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return new Date(Date.UTC(v.getUTCFullYear(), v.getUTCMonth(), v.getUTCDate()));
  const m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v) : null;
  if (!m) throw new HttpError(400, `${field} must be a date like 2026-10-22.`, field);
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) throw new HttpError(400, `${field} is not a real date.`, field);
  return d;
}
export const optDate = (v: string | Date | null | undefined, field: string) => (v === null || v === undefined || v === "" ? null : parseDate(v, field));
export function assertDateOrder(start: Date | null | undefined, end: Date | null | undefined, message: string, field: string): void {
  if (start && end && end.getTime() < start.getTime()) throw new HttpError(400, message, field);
}
export function assertDecimalPlaces(value: unknown, places: number, message: string, field: string): void {
  if (value === null || value === undefined || String(value).trim() === "") return;
  const match = /^[+-]?\d+(?:\.(\d+))?$/.exec(String(value).trim());
  // trailing zeros are not decimals: the server itself hands out "10.000000" and the screen sends it back
  if (match && (match[1] ?? "").replace(/0+$/, "").length > places) throw new HttpError(400, message, field);
}
export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
// Today's date in the business time zone (Nepal; APP_TIME_ZONE can change it), not the server's UTC date.
export const today = () => dateInZone(new Date(), process.env.APP_TIME_ZONE || BUSINESS_TIME_ZONE);

// ---- fiscal year ----
// The document's fiscal year must exist, be active and OPEN, and the document date must fall inside it.
// With no code given, the fiscal year that contains the date is used.
export async function resolveFiscalYear(tx: Tx, companyId: number, date: Date, code?: string | null) {
  const where = code
    ? and(eq(S.fiscalYear.companyId, companyId), eq(S.fiscalYear.code, code))
    : and(eq(S.fiscalYear.companyId, companyId), lte(S.fiscalYear.startDate, date), gte(S.fiscalYear.endDate, date));
  const [fy] = await tx.select().from(S.fiscalYear).where(where).limit(1).for("share");
  if (!fy) throw new HttpError(400, code ? `Fiscal year ${code} does not exist in this company.` : "No fiscal year covers this date.", "fiscalYear");
  if (!fy.isActive) throw new HttpError(409, `Fiscal year ${fy.code} is not active.`, "fiscalYear");
  if (fy.isClosed) throw new HttpError(409, `Fiscal year ${fy.code} is closed.`, "fiscalYear");
  const [closeOperation] = await tx.execute(sql`select current_setting('namo.year_end_close_operation', true) as allowed`) as any[];
  if (closeOperation?.allowed !== "true") {
    const activeClose = await tx.execute(sql`SELECT 1 FROM "FiscalYearClose" WHERE "fiscalYearId"=${fy.id} AND status='CLOSED' LIMIT 1`) as any[];
    if (activeClose.length) throw new HttpError(409, `Fiscal year ${fy.code} has an active year-end close. Reopen it before posting.`, "fiscalYear");
  }
  if (date.getTime() < fy.startDate.getTime() || date.getTime() > fy.endDate.getTime()) {
    throw new HttpError(400, `The date is outside fiscal year ${fy.code}.`, "date");
  }
  return fy;
}

export async function assertBranch(tx: Tx, companyId: number, branchId: number) {
  const [b] = await tx.select({ id: S.branch.id, isActive: S.branch.isActive }).from(S.branch).where(and(eq(S.branch.id, branchId), eq(S.branch.companyId, companyId)));
  if (!b) throw new HttpError(404, "Branch not found in this company.", "branchId");
  if (!b.isActive) throw new HttpError(409, "Branch is not active.", "branchId");
}

// The vendor is a general ledger (it can be "Cash A/C" as well as a supplier). The optional sub-ledger must belong to it.
export async function assertVendorLedger(tx: Tx, companyId: number, vendorGLId: number, subLedgerId: number | null | undefined, opts: { requireSubWhenFlagged?: boolean } = {}) {
  const [gl] = await tx.select().from(S.generalLedger).where(and(eq(S.generalLedger.id, vendorGLId), eq(S.generalLedger.companyId, companyId)));
  if (!gl) throw new HttpError(404, "Vendor ledger not found in this company.", "vendorGLId");
  if (!gl.isActive) throw new HttpError(409, `Ledger ${gl.code} is not active.`, "vendorGLId");
  if (subLedgerId) {
    const [sl] = await tx.select().from(S.subLedger).where(eq(S.subLedger.id, subLedgerId));
    if (!sl || sl.generalLedgerId !== vendorGLId) throw new HttpError(400, "That sub-ledger does not belong to the vendor ledger.", "subLedgerId");
  } else if (opts.requireSubWhenFlagged && gl.requiresSubLedger) {
    throw new HttpError(400, `Ledger ${gl.code} needs a sub-ledger.`, "subLedgerId");
  }
  return gl;
}

// ---- numbering ----
// Next number for a document type in a branch and fiscal year: highest purely numeric number + 1, zero-padded to 4.
// A transaction-scoped advisory lock stops two people taking the same number at the same moment.
export async function nextNumber(tx: Tx, table: "PurchaseOrder" | "PurchaseChallan" | "SalesChallan" | "PurchaseBill" | "SalesInvoice" | "JournalVoucher" | "StockEntry", col: "orderNumber" | "challanNumber" | "invoiceNumber" | "voucherNumber" | "entryNumber", branchId: number, fiscalYear: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${table}:${branchId}:${fiscalYear}`}))`);
  // a journal voucher number is unique per branch across fiscal years (its unique index has no fiscal year)
  const yearTest = table === "JournalVoucher" ? sql`true` : sql`"fiscalYear" = ${fiscalYear}`;
  const r = (await tx.execute(sql`
    select coalesce(max((${sql.identifier(col)})::bigint), 0)::text as n
      from ${sql.identifier(table)}
     where "branchId" = ${branchId} and ${yearTest} and ${sql.identifier(col)} ~ '^[0-9]{1,15}$'`)) as any[];
  return String(BigInt(r[0].n) + 1n).padStart(4, "0");
}

export const idList = (ids: number[]) => sql.join(ids.map((i) => sql`${i}`), sql`, `);
