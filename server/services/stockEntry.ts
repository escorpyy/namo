import { and, asc, desc, eq, ilike, or, sql } from "drizzle-orm";
import * as S from "../db/schema";
import { HttpError } from "../routes/_util";
import { numberForSave } from "./numberSeries";
import { type Actor, type Opts, type Tx, assertBranch, inActorTx, inTx, optDate, parseDate, resolveFiscalYear } from "./purchase/common";
import { resolveLines, type LineInput } from "./purchase/lines";
import { fmt } from "./purchase/money";
import { assertStockCovers, recordMovements } from "./stockLedger";
import { entryControlsOf, ruleOutcome } from "./entryControl";
import { guardPeriod, type LockOverride } from "./periodLock";

// STOCK ENTRY: Transfer (location to location), Adjustment (quantity corrected up or down with a reason), Issue (goods handed out to someone) and Consumption (goods used up). See schema/stockEntry.ts.
//   draft ──confirm──▶ confirmed (stock has moved; immutable) ──reverse──▶ reversed (the opposite movements were written)
// Nothing is posted to the ledger: the books are periodic and the closing stock value comes from the stock valuation.

export type StockEntryType = "TRANSFER" | "ADJUSTMENT" | "ISSUE" | "CONSUMPTION";
export const STOCK_ENTRY_TYPES: readonly StockEntryType[] = ["TRANSFER", "ADJUSTMENT", "ISSUE", "CONSUMPTION"];
export const ADJUSTMENT_REASONS = ["PHYSICAL_COUNT", "DAMAGED", "EXPIRED", "WASTAGE", "LOST_OR_STOLEN", "FOUND", "OTHER"] as const;
export type AdjustmentReason = (typeof ADJUSTMENT_REASONS)[number];
export type StockEntryLineInput = Pick<LineInput, "productId" | "altQty" | "altUnitId" | "qty" | "unitId"> & { batchNo?: string | null; expiryDate?: string | Date | null };
export type StockEntryInput = {
  id?: number; companyId: number; branchId: number; entryType: StockEntryType; entryNumber?: string | null; numberSeriesId?: number | null;
  entryDate: string | Date; fiscalYear?: string; locationId?: number | null; toLocationId?: number | null;
  direction?: "INCREASE" | "DECREASE" | null; reason?: AdjustmentReason | null; issuedTo?: string | null; remarks?: string | null;
  lines: StockEntryLineInput[];
};
export type StockEntryOpts = Opts & { lockOverride?: LockOverride };

const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const like = (s: string) => `%${s.replace(/[\\%_]/g, "\\$&")}%`;
const DOC_TYPE = { TRANSFER: "STOCK_TRANSFER", ADJUSTMENT: "STOCK_ADJUSTMENT", ISSUE: "STOCK_ISSUE", CONSUMPTION: "STOCK_CONSUMPTION" } as const;
export const entryDocType = (t: StockEntryType) => DOC_TYPE[t];
const WORD = { TRANSFER: "transfer", ADJUSTMENT: "adjustment", ISSUE: "issue", CONSUMPTION: "consumption" } as const;
const word = (t: StockEntryType) => WORD[t];
const stateOf = (e: { isConfirmed: boolean; reversedAt: Date | null }) => (e.reversedAt ? "REVERSED" : e.isConfirmed ? "CONFIRMED" : "DRAFT");

async function lockEntry(tx: Tx, id: number) {
  const [e] = await tx.select().from(S.stockEntry).where(eq(S.stockEntry.id, id)).for("update");
  if (!e) throw new HttpError(404, "Stock entry not found.");
  return e;
}

async function assertLocation(tx: Tx, companyId: number, id: number | null | undefined, field: string, label: string) {
  if (!id) return;
  const [l] = await tx.select({ isActive: S.location.isActive, code: S.location.code }).from(S.location).where(and(eq(S.location.id, id), eq(S.location.companyId, companyId)));
  if (!l) throw new HttpError(404, `${label} not found in this company.`, field);
  if (!l.isActive) throw new HttpError(409, `Location ${l.code} is not active.`, field);
}

export function saveStockEntry(input: StockEntryInput, actor: Actor, opts: StockEntryOpts = {}) {
  return inActorTx(actor, opts.tx, async (tx) => {
    const entryDate = parseDate(input.entryDate, "entryDate");
    const type = input.entryType;
    if (!STOCK_ENTRY_TYPES.includes(type)) throw new HttpError(400, "entryType must be TRANSFER, ADJUSTMENT, ISSUE or CONSUMPTION.", "entryType");
    if (!input.lines?.length) throw new HttpError(400, `A stock ${word(type)} needs at least one line.`, "lines");
    let existing: Awaited<ReturnType<typeof lockEntry>> | null = null;
    if (input.id) {
      existing = await lockEntry(tx, input.id);
      if (existing.companyId !== input.companyId || existing.branchId !== input.branchId) throw new HttpError(400, "A stock entry cannot be moved to another company or branch.");
      if (existing.entryType !== type) throw new HttpError(400, "The type of a stock entry cannot be changed.", "entryType");
      if (existing.isConfirmed) throw new HttpError(409, `A confirmed stock ${word(type)} cannot be edited.`);
    }
    await assertBranch(tx, input.companyId, input.branchId);
    await guardPeriod(tx, input.companyId, [entryDate], opts.lockOverride, "entryDate");

    const locationId = input.locationId ?? null, toLocationId = input.toLocationId ?? null;
    if (type === "TRANSFER") {
      if (!toLocationId) throw new HttpError(400, "Choose the location the goods go to.", "toLocationId");
      if (locationId === toLocationId) throw new HttpError(400, "The goods cannot be moved to the location they are already in.", "toLocationId");
      if (input.direction || input.reason) throw new HttpError(400, "A transfer has no direction or reason.", "direction");
    } else if (type === "ISSUE" || type === "CONSUMPTION") {
      if (toLocationId) throw new HttpError(400, `A stock ${word(type)} has no destination location.`, "toLocationId");
      if (input.direction || input.reason) throw new HttpError(400, `A stock ${word(type)} has no direction or reason.`, "direction");
      if (type === "ISSUE" && !input.issuedTo?.trim()) throw new HttpError(400, "Say who the goods are issued to (a person, department or job).", "issuedTo");
    } else {
      if (toLocationId) throw new HttpError(400, "An adjustment has no destination location.", "toLocationId");
      if (input.direction !== "INCREASE" && input.direction !== "DECREASE") throw new HttpError(400, "Say whether the adjustment increases or decreases stock.", "direction");
      if (!input.reason || !ADJUSTMENT_REASONS.includes(input.reason)) throw new HttpError(400, "Choose the reason for the adjustment.", "reason");
    }
    await assertLocation(tx, input.companyId, locationId, "locationId", type === "TRANSFER" ? "From location" : "Location");
    await assertLocation(tx, input.companyId, toLocationId, "toLocationId", "To location");

    const fy = await resolveFiscalYear(tx, input.companyId, entryDate, input.fiscalYear ?? null);
    const lines = await resolveLines(tx, input.companyId, input.lines);
    if (lines.some((l) => l.productType !== "STOCK")) throw new HttpError(400, `A stock ${word(type)} carries stock items only.`, "lines");
    const numbered = await numberForSave(tx, {
      companyId: input.companyId, userId: actor.userId, documentType: entryDocType(type), seriesId: input.numberSeriesId, typed: input.entryNumber,
      branchId: input.branchId, fiscalYear: fy.code, existing: existing ? { number: existing.entryNumber, numberSeriesId: existing.numberSeriesId } : null,
    });
    const header = {
      companyId: input.companyId, branchId: input.branchId, entryType: type, entryNumber: numbered.number, numberSeriesId: numbered.seriesId, entryDate, fiscalYear: fy.code,
      locationId, toLocationId, direction: type === "ADJUSTMENT" ? input.direction! : null, reason: type === "ADJUSTMENT" ? input.reason! : null,
      issuedTo: type === "ISSUE" || type === "CONSUMPTION" ? input.issuedTo?.trim() || null : null,
      remarks: input.remarks?.trim() || null, updatedAt: new Date(),
    };
    let id: number;
    if (existing) {
      id = existing.id;
      await tx.delete(S.stockEntryLine).where(eq(S.stockEntryLine.stockEntryId, id));
      await tx.update(S.stockEntry).set(header).where(eq(S.stockEntry.id, id));
    } else {
      [{ id }] = await tx.insert(S.stockEntry).values({ ...header, createdBy: actor.userId }).returning({ id: S.stockEntry.id });
    }
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i], src = input.lines[i];
      await tx.insert(S.stockEntryLine).values({
        stockEntryId: id, lineNumber: l.lineNumber, productId: l.productId, altQty: l.altQty === null ? null : fmt(l.altQty), altUnitId: l.altUnitId,
        qty: fmt(l.qty), unitId: l.unitId, batchNo: src.batchNo?.trim() || null, expiryDate: optDate(src.expiryDate, "expiryDate"),
      });
    }
    return { id, entryNumber: numbered.number, fiscalYear: fy.code };
  });
}

type EntryRow = Awaited<ReturnType<typeof lockEntry>>;
type LineRowDb = typeof S.stockEntryLine.$inferSelect;

// The stock lines a confirmed entry takes out, and the ones it puts in, as the ledger needs them.
function legs(e: EntryRow, lines: LineRowDb[]) {
  const asLine = (l: LineRowDb, locationId: number | null) => ({ id: l.id, lineNumber: l.lineNumber, productId: l.productId, qty: l.qty, locationId, batchNo: l.batchNo, expiryDate: l.expiryDate });
  if (e.entryType === "TRANSFER") return { out: lines.map((l) => asLine(l, e.locationId)), in: lines.map((l) => asLine(l, e.toLocationId)) };
  if (e.entryType !== "ADJUSTMENT") return { out: lines.map((l) => asLine(l, e.locationId)), in: [] }; // issue and consumption: goods leave the location
  return e.direction === "INCREASE" ? { out: [], in: lines.map((l) => asLine(l, e.locationId)) } : { out: lines.map((l) => asLine(l, e.locationId)), in: [] };
}

async function checkTracking(tx: Tx, lines: LineRowDb[]) {
  for (const l of lines) {
    const [sd] = await tx.select({ tracksBatch: S.stockDetail.tracksBatch, tracksExpiry: S.stockDetail.tracksExpiry }).from(S.stockDetail).where(eq(S.stockDetail.productId, l.productId));
    if (sd?.tracksBatch && !l.batchNo) throw new HttpError(409, `Line ${l.lineNumber}: this product is batch-tracked; choose the batch.`, "lines");
    if (sd?.tracksExpiry && !l.expiryDate) throw new HttpError(409, `Line ${l.lineNumber}: this product expires; enter the expiry date of the batch.`, "lines");
  }
}

// Confirm = the stock really moved. Batch / expiry present where tracked, the source has enough, then the movements are written.
export function confirmStockEntry(id: number, actor: Actor, opts: StockEntryOpts = {}) {
  return inActorTx(actor, opts.tx, async (tx) => {
    const e = await lockEntry(tx, id);
    if (e.isConfirmed) throw new HttpError(409, `Stock ${word(e.entryType)} is already confirmed.`);
    await resolveFiscalYear(tx, e.companyId, e.entryDate, e.fiscalYear);
    await guardPeriod(tx, e.companyId, [e.entryDate], opts.lockOverride, "entryDate");
    const lines = await tx.select().from(S.stockEntryLine).where(eq(S.stockEntryLine.stockEntryId, id)).orderBy(asc(S.stockEntryLine.lineNumber));
    if (!lines.length) throw new HttpError(409, `A stock ${word(e.entryType)} without lines cannot be confirmed.`);
    await checkTracking(tx, lines);
    const g = legs(e, lines);
    if (g.out.length) {
      const rule = (await entryControlsOf(tx, e.companyId))[entryDocType(e.entryType)].zeroStock.rule;
      await assertStockCovers(tx, { companyId: e.companyId, branchId: e.branchId }, lines.map((l) => ({ ...l, locationId: e.locationId })), (message) => ruleOutcome(rule, opts.acknowledge, message, "lines"));
    }
    await tx.update(S.stockEntry).set({ isConfirmed: true, confirmedAt: new Date(), confirmedBy: actor.userId, updatedAt: new Date() }).where(eq(S.stockEntry.id, id));
    const h = { companyId: e.companyId, branchId: e.branchId, date: e.entryDate, source: "STOCK_ENTRY" as const, sourceId: id };
    if (g.out.length) await recordMovements(tx, { ...h, direction: "OUT" }, g.out);
    if (g.in.length) await recordMovements(tx, { ...h, direction: "IN" }, g.in);
    return { id, isConfirmed: true as const };
  });
}

// Reverse = write the opposite movements, dated `date` (the entry's own date when none is given). The entry stays as a record.
export function reverseStockEntry(id: number, actor: Actor, o: { date?: string | Date | null; reason: string }, opts: StockEntryOpts = {}) {
  return inActorTx(actor, opts.tx, async (tx) => {
    const e = await lockEntry(tx, id);
    if (!e.isConfirmed) throw new HttpError(409, `Only a confirmed stock ${word(e.entryType)} can be reversed; delete a draft instead.`);
    if (e.reversedAt) throw new HttpError(409, `Stock ${word(e.entryType)} is already reversed.`);
    const reason = o.reason?.trim();
    if (!reason) throw new HttpError(400, "Give the reason for the reversal.", "reason");
    if (reason.length > 255) throw new HttpError(400, "The reason can be 255 characters at most.", "reason");
    const date = o.date ? parseDate(o.date, "date") : e.entryDate;
    if (date < e.entryDate) throw new HttpError(400, "The reversal cannot be dated before the entry.", "date");
    await resolveFiscalYear(tx, e.companyId, date, null);
    await guardPeriod(tx, e.companyId, [date], opts.lockOverride, "date");
    const lines = await tx.select().from(S.stockEntryLine).where(eq(S.stockEntryLine.stockEntryId, id)).orderBy(asc(S.stockEntryLine.lineNumber));
    const g = legs(e, lines);
    // what the entry put in comes out again, and the other way round
    if (g.in.length) {
      const rule = (await entryControlsOf(tx, e.companyId))[entryDocType(e.entryType)].zeroStock.rule;
      await assertStockCovers(tx, { companyId: e.companyId, branchId: e.branchId }, g.in, (message) => ruleOutcome(rule, opts.acknowledge, `Cannot reverse: ${message}`, "lines"));
    }
    await tx.update(S.stockEntry).set({ reversedAt: new Date(), reversedBy: actor.userId, reversalReason: reason, updatedAt: new Date() }).where(eq(S.stockEntry.id, id));
    const h = { companyId: e.companyId, branchId: e.branchId, date, source: "STOCK_ENTRY" as const, sourceId: id };
    if (g.in.length) await recordMovements(tx, { ...h, direction: "OUT" }, g.in);
    if (g.out.length) await recordMovements(tx, { ...h, direction: "IN" }, g.out);
    return { id, reversed: true as const };
  });
}

export function deleteStockEntry(id: number, actor: Actor, opts: StockEntryOpts = {}) {
  return inActorTx(actor, opts.tx, async (tx) => {
    const e = await lockEntry(tx, id);
    if (e.isConfirmed) throw new HttpError(409, `A confirmed stock ${word(e.entryType)} cannot be deleted; reverse it instead.`);
    await tx.delete(S.stockEntry).where(eq(S.stockEntry.id, id));
    return { id, deleted: true as const };
  });
}

export type StockEntryFilter = { companyId: number; entryType?: StockEntryType; branchId?: number; fiscalYear?: string; status?: string; search?: string; limit?: number };

export function listStockEntries(f: StockEntryFilter, opts: Opts = {}) {
  return inTx(opts.tx, async (tx) => {
    const E = S.stockEntry, w = [eq(E.companyId, f.companyId)];
    if (f.entryType) w.push(eq(E.entryType, f.entryType));
    if (f.branchId) w.push(eq(E.branchId, f.branchId));
    if (f.fiscalYear) w.push(eq(E.fiscalYear, f.fiscalYear));
    if (f.status === "DRAFT") w.push(eq(E.isConfirmed, false));
    if (f.status === "CONFIRMED") w.push(and(eq(E.isConfirmed, true), sql`${E.reversedAt} is null`)!);
    if (f.status === "REVERSED") w.push(sql`${E.reversedAt} is not null`);
    if (f.search?.trim()) w.push(or(ilike(E.entryNumber, like(f.search.trim())), ilike(E.remarks, like(f.search.trim())), ilike(E.issuedTo, like(f.search.trim())))!);
    const rows = await tx.select({
      id: E.id, entryType: E.entryType, entryNumber: E.entryNumber, entryDate: E.entryDate, fiscalYear: E.fiscalYear, locationId: E.locationId, toLocationId: E.toLocationId,
      direction: E.direction, reason: E.reason, issuedTo: E.issuedTo, isConfirmed: E.isConfirmed, reversedAt: E.reversedAt,
      locationName: sql<string | null>`(select l.name from "Location" l where l.id = ${E.locationId})`,
      toLocationName: sql<string | null>`(select l.name from "Location" l where l.id = ${E.toLocationId})`,
      lineCount: sql<number>`(select count(*)::int from "StockEntryLine" l where l."stockEntryId" = "StockEntry"."id")`,
      totalQty: sql<string>`coalesce((select sum(l.qty) from "StockEntryLine" l where l."stockEntryId" = "StockEntry"."id"), 0)`,
    }).from(E).where(and(...w)).orderBy(desc(E.entryDate), desc(E.id)).limit(Math.min(f.limit ?? 100, 500));
    return rows.map((r) => ({ ...r, entryDate: iso(r.entryDate), reversedAt: r.reversedAt ? r.reversedAt.toISOString() : null, status: stateOf(r) }));
  });
}

export function getStockEntry(id: number, companyId: number, opts: Opts = {}) {
  return inTx(opts.tx, async (tx) => {
    const [e] = await tx.select().from(S.stockEntry).where(and(eq(S.stockEntry.id, id), eq(S.stockEntry.companyId, companyId)));
    if (!e) throw new HttpError(404, "Stock entry not found.");
    const lines = await tx.select().from(S.stockEntryLine).where(eq(S.stockEntryLine.stockEntryId, id)).orderBy(asc(S.stockEntryLine.lineNumber));
    const names = new Map((await tx.select({ id: S.location.id, name: S.location.name }).from(S.location).where(eq(S.location.companyId, companyId))).map((l) => [l.id, l.name]));
    return {
      ...e, entryDate: iso(e.entryDate), state: stateOf(e), reversedAt: e.reversedAt ? e.reversedAt.toISOString() : null,
      locationName: e.locationId ? names.get(e.locationId) ?? null : null, toLocationName: e.toLocationId ? names.get(e.toLocationId) ?? null : null,
      lines: lines.map((l) => ({ ...l, expiryDate: iso(l.expiryDate) })),
    };
  });
}
