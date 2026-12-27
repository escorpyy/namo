import { and, asc, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import * as S from "../db/schema";
import { HttpError } from "../routes/_util";
import { numberForSave } from "./numberSeries";
import { type Actor, type Opts, type Tx, assertBranch, inActorTx, inTx, optDate, parseDate, resolveFiscalYear } from "./purchase/common";
import { resolveLines, type LineInput } from "./purchase/lines";
import { div, fmt, mul, toMicro, ZERO, type Micro } from "./purchase/money";
import { bomPlan } from "./bomPlan";
import { stockValuation } from "./stockValuation";
import { assertStockCovers, recordMovements } from "./stockLedger";
import { entryControlsOf, ruleOutcome } from "./entryControl";
import { guardPeriod, type LockOverride } from "./periodLock";
import { serviceCost } from "./purchase/importCostBasis";

// STOCK ENTRY: Transfer (location to location), Adjustment (quantity corrected up or down with a reason), Issue (goods handed out to someone), Consumption (goods used up),
// Issue Return (goods back from an issue) and Finished Goods Receipt (made goods received out of an issue, costed from the materials plus the factory costs). See schema/stockEntry.ts.
//   draft ──confirm──▶ confirmed (stock has moved; immutable) ──reverse──▶ reversed (the opposite movements were written)
// Physical Stock is a count of one location: each line carries the counted quantity, and confirming moves only the difference from the book quantity.
// Nothing is posted to the ledger: the books are periodic and the closing stock value comes from the stock valuation.

export type StockEntryType = "TRANSFER" | "ADJUSTMENT" | "ISSUE" | "CONSUMPTION" | "ISSUE_RETURN" | "FINISHED_GOODS" | "PHYSICAL";
export const STOCK_ENTRY_TYPES: readonly StockEntryType[] = ["TRANSFER", "ADJUSTMENT", "ISSUE", "CONSUMPTION", "ISSUE_RETURN", "FINISHED_GOODS", "PHYSICAL"];
export const ADJUSTMENT_REASONS = ["PHYSICAL_COUNT", "DAMAGED", "EXPIRED", "WASTAGE", "LOST_OR_STOLEN", "FOUND", "OTHER"] as const;
export type AdjustmentReason = (typeof ADJUSTMENT_REASONS)[number];
export type StockEntryCostInput = { generalLedgerId: number; purchaseBillId?: number | null; amount: string | number; remarks?: string | null };
export type StockEntryLineInput = Pick<LineInput, "productId" | "altQty" | "altUnitId" | "qty" | "unitId"> & { batchNo?: string | null; expiryDate?: string | Date | null };
export type StockEntryInput = {
  id?: number; companyId: number; branchId: number; entryType: StockEntryType; entryNumber?: string | null; numberSeriesId?: number | null;
  entryDate: string | Date; fiscalYear?: string; locationId?: number | null; toLocationId?: number | null;
  direction?: "INCREASE" | "DECREASE" | null; reason?: AdjustmentReason | null; issuedTo?: string | null; issueEntryId?: number | null; remarks?: string | null;
  lines: StockEntryLineInput[]; costs?: StockEntryCostInput[];
  bomId?: number | null; bomQty?: string | number | null;
};
export type StockEntryOpts = Opts & { lockOverride?: LockOverride };

const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const like = (s: string) => `%${s.replace(/[\\%_]/g, "\\$&")}%`;
const DOC_TYPE = { TRANSFER: "STOCK_TRANSFER", ADJUSTMENT: "STOCK_ADJUSTMENT", ISSUE: "STOCK_ISSUE", CONSUMPTION: "STOCK_CONSUMPTION", ISSUE_RETURN: "STOCK_ISSUE_RETURN", FINISHED_GOODS: "STOCK_FINISHED_GOODS", PHYSICAL: "STOCK_PHYSICAL" } as const;
export const entryDocType = (t: StockEntryType) => DOC_TYPE[t];
const WORD = { TRANSFER: "transfer", ADJUSTMENT: "adjustment", ISSUE: "issue", CONSUMPTION: "consumption", ISSUE_RETURN: "issue return", FINISHED_GOODS: "finished goods receipt", PHYSICAL: "physical count" } as const;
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

// What the books held in one location on a date, per product and batch (the bucket the count is taken against).
// A null location means the stock that was received with no location.
async function bookStock(tx: Tx, h: { companyId: number; branchId: number; locationId: number | null; asOf: Date }, productIds?: number[]) {
  const m = S.stockMovement;
  const rows = await tx.select({ productId: m.productId, batchNo: m.batchNo, expiryDate: sql<string | null>`max(${m.expiryDate})::text`, qty: sql<string>`sum(${m.qty})` }).from(m)
    .where(and(eq(m.companyId, h.companyId), eq(m.branchId, h.branchId), h.locationId === null ? sql`${m.locationId} is null` : eq(m.locationId, h.locationId),
      sql`${m.movementDate} <= ${iso(h.asOf)}`, productIds ? inArray(m.productId, productIds) : sql`true`))
    .groupBy(m.productId, m.batchNo);
  return new Map(rows.map((r) => [`${r.productId}|${r.batchNo ?? ""}`, { ...r, qty: toMicro(r.qty) }]));
}

// The sheet a physical count starts from: everything the books say is in the location on that date.
export function countSheet(companyId: number, branchId: number, locationId: number | null, date: string | Date, opts: Opts = {}) {
  return inTx(opts.tx, async (tx) => {
    const rows = [...(await bookStock(tx, { companyId, branchId, locationId, asOf: parseDate(date, "date") })).values()];
    return rows.filter((r) => r.qty !== ZERO)
      .sort((a, b) => a.productId - b.productId || (a.batchNo ?? "").localeCompare(b.batchNo ?? ""))
      .map((r) => ({ productId: r.productId, batchNo: r.batchNo, expiryDate: r.expiryDate, qty: fmt(r.qty) }));
  });
}

// What an issue handed out and what has come back: per product and batch. Only confirmed, not reversed returns count; `exceptId` leaves one return out (the one being checked).
async function issueBalance(tx: Tx, issueId: number, exceptId: number | null) {
  const issued = await tx.select({ productId: S.stockEntryLine.productId, batchNo: S.stockEntryLine.batchNo, qty: sql<string>`sum(${S.stockEntryLine.qty})` })
    .from(S.stockEntryLine).where(eq(S.stockEntryLine.stockEntryId, issueId)).groupBy(S.stockEntryLine.productId, S.stockEntryLine.batchNo);
  const back = await tx.select({ productId: S.stockEntryLine.productId, batchNo: S.stockEntryLine.batchNo, qty: sql<string>`sum(${S.stockEntryLine.qty})` })
    .from(S.stockEntryLine).innerJoin(S.stockEntry, eq(S.stockEntry.id, S.stockEntryLine.stockEntryId))
    .where(and(eq(S.stockEntry.issueEntryId, issueId), eq(S.stockEntry.entryType, "ISSUE_RETURN"), eq(S.stockEntry.isConfirmed, true), sql`${S.stockEntry.reversedAt} is null`, exceptId ? sql`${S.stockEntry.id} <> ${exceptId}` : sql`true`))
    .groupBy(S.stockEntryLine.productId, S.stockEntryLine.batchNo);
  const key = (r: { productId: number; batchNo: string | null }) => `${r.productId}|${r.batchNo ?? ""}`;
  const m = new Map<string, { productId: number; batchNo: string | null; issued: bigint; returned: bigint }>();
  for (const r of issued) m.set(key(r), { productId: r.productId, batchNo: r.batchNo, issued: toMicro(r.qty), returned: ZERO });
  for (const r of back) { const x = m.get(key(r)); if (x) x.returned += toMicro(r.qty); }
  return m;
}

// A return may not bring back more than the issue handed out and nothing has returned yet, and only goods that were on that issue.
async function assertReturnable(tx: Tx, issueId: number, exceptId: number | null, lines: { lineNumber: number; productId: number; qty: string | number; batchNo?: string | null }[]) {
  const bal = await issueBalance(tx, issueId, exceptId);
  const ask = new Map<string, { first: number; productId: number; batchNo: string | null; qty: bigint }>();
  for (const l of lines) {
    const k = `${l.productId}|${l.batchNo ?? ""}`, cur = ask.get(k);
    if (cur) cur.qty += toMicro(l.qty); else ask.set(k, { first: l.lineNumber, productId: l.productId, batchNo: l.batchNo ?? null, qty: toMicro(l.qty) });
  }
  for (const [k, a] of ask) {
    const b = bal.get(k);
    if (!b) throw new HttpError(409, `Line ${a.first}: this product${a.batchNo ? ` (batch ${a.batchNo})` : ""} was not on the issue.`, "lines");
    const left = b.issued - b.returned;
    if (a.qty > left) throw new HttpError(409, `Line ${a.first}: only ${fmt(left < ZERO ? ZERO : left)} left to return on the issue (${fmt(b.issued)} issued, ${fmt(b.returned)} already returned), ${fmt(a.qty)} entered.`, "lines");
  }
}

// The one finished goods receipt (draft or confirmed, not reversed) that already uses an issue, other than `exceptId`.
async function receiptOfIssue(tx: Tx, issueId: number, exceptId: number | null, confirmedOnly: boolean) {
  const E = S.stockEntry;
  const [r] = await tx.select({ id: E.id, n: E.entryNumber, confirmed: E.isConfirmed }).from(E)
    .where(and(eq(E.issueEntryId, issueId), eq(E.entryType, "FINISHED_GOODS"), sql`${E.reversedAt} is null`, confirmedOnly ? eq(E.isConfirmed, true) : sql`true`, exceptId ? sql`${E.id} <> ${exceptId}` : sql`true`)).limit(1);
  return r ?? null;
}

// What the goods of a receipt cost: the issue's materials (issued less returned, each at the rate it was taken at) plus the factory costs, spread over the received quantity.
// `problem` says why no cost can be worked out yet (the receipt cannot be confirmed then).
async function costBuild(tx: Tx, issueId: number, receiptId: number | null, lines: { qty: string | number }[], costAmounts: (string | number)[]) {
  const issLines = await tx.select().from(S.stockEntryLine).where(eq(S.stockEntryLine.stockEntryId, issueId));
  const bal = await issueBalance(tx, issueId, receiptId);
  const rateOf = new Map<number, Micro | null>();
  for (const l of issLines) rateOf.set(l.productId, l.consumedRate === null ? null : toMicro(l.consumedRate));
  let materials = ZERO, problem: string | null = null;
  for (const b of bal.values()) {
    const net = b.issued - b.returned;
    if (net <= ZERO) continue;
    const rate = rateOf.get(b.productId) ?? null;
    if (rate === null) { problem = "A material on the issue had no cost on record when it was issued, so the cost cannot be worked out."; continue; }
    materials += mul(net, rate);
  }
  const factory = costAmounts.reduce<Micro>((a, x) => a + toMicro(x), ZERO);
  const qty = lines.reduce<Micro>((a, l) => a + toMicro(l.qty), ZERO);
  const total = materials + factory;
  if (!problem && total <= ZERO) problem = "There is no cost to put on the goods: the issue carries no cost and no factory costs were entered.";
  const unitCost = qty > ZERO && !problem ? div(total, qty) : null;
  return { materials, factory, total, qty, unitCost, problem };
}

// Service bills (wages, power, repairs...) tagged to a receipt as factory costs. Each must be a posted, not reversed, plain service purchase bill of this branch,
// not tagged to an import goods bill, and not already used by another receipt that stands. Its cost is the same as a linked service cost: basic amount plus its "part of cost" terms, without claimable VAT.
async function billCosts(tx: Tx, companyId: number, branchId: number, billIds: number[], receiptId: number | null) {
  const out = new Map<number, { amount: string; invoiceNumber: string }>();
  if (!billIds.length) return out;
  const B = S.purchaseBill;
  const rows = await tx.select({ id: B.id, branchId: B.branchId, invoiceNumber: B.invoiceNumber, type: B.purchaseType, posted: B.isPosted, amount: serviceCost, reversalOfId: B.reversalOfId, mainBillId: B.mainBillId, returnOfBillId: B.returnOfBillId, importFor: B.importCostForBillId,
    reversed: sql<boolean>`exists (select 1 from "PurchaseBill" r where r."reversalOfId" = ${B.id} and r."isPosted")` })
    .from(B).where(and(eq(B.companyId, companyId), inArray(B.id, billIds)));
  for (const id of billIds) {
    const b = rows.find((r) => r.id === id);
    if (!b) throw new HttpError(404, "A service bill chosen as a factory cost was not found in this company.", "costs");
    const no = b.invoiceNumber;
    if (b.branchId !== branchId) throw new HttpError(400, `Bill ${no} belongs to another branch.`, "costs");
    if (b.type !== "SERVICE_PURCHASE_OTHERS" || b.reversalOfId || b.mainBillId || b.returnOfBillId) throw new HttpError(400, `Bill ${no} is not a service purchase bill.`, "costs");
    if (!b.posted || b.reversed) throw new HttpError(409, `Bill ${no} is ${b.reversed ? "reversed" : "not posted yet"}; only a posted service bill can be a factory cost.`, "costs");
    if (b.importFor) throw new HttpError(409, `Bill ${no} is already tagged to an import goods bill.`, "costs");
    if (!(toMicro(b.amount) > ZERO)) throw new HttpError(409, `Bill ${no} has no amount to cost.`, "costs");
    const [used] = await tx.select({ n: S.stockEntry.entryNumber }).from(S.stockEntryCost).innerJoin(S.stockEntry, eq(S.stockEntry.id, S.stockEntryCost.stockEntryId))
      .where(and(eq(S.stockEntryCost.purchaseBillId, id), sql`${S.stockEntry.reversedAt} is null`, receiptId ? sql`${S.stockEntry.id} <> ${receiptId}` : sql`true`)).limit(1);
    if (used) throw new HttpError(409, `Bill ${no} is already a factory cost of receipt ${used.n}.`, "costs");
    out.set(id, { amount: b.amount, invoiceNumber: no });
  }
  return out;
}

export function saveStockEntry(input: StockEntryInput, actor: Actor, opts: StockEntryOpts = {}) {
  return inActorTx(actor, opts.tx, async (tx) => {
    const entryDate = parseDate(input.entryDate, "entryDate");
    const type = input.entryType;
    if (!STOCK_ENTRY_TYPES.includes(type)) throw new HttpError(400, "entryType must be TRANSFER, ADJUSTMENT, ISSUE, CONSUMPTION, ISSUE_RETURN, FINISHED_GOODS or PHYSICAL.", "entryType");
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
    } else if (type === "ISSUE_RETURN" || type === "FINISHED_GOODS") {
      if (toLocationId) throw new HttpError(400, `A ${word(type)} has no destination location.`, "toLocationId");
      if (input.direction || input.reason) throw new HttpError(400, `A ${word(type)} has no direction or reason.`, "direction");
      {
        if (!input.issueEntryId) throw new HttpError(400, type === "FINISHED_GOODS" ? "Choose the issue whose materials these goods were made from." : "Choose the issue these goods come back from.", "issueEntryId");
        const [iss] = await tx.select().from(S.stockEntry).where(and(eq(S.stockEntry.id, input.issueEntryId), eq(S.stockEntry.companyId, input.companyId)));
        if (!iss || iss.entryType !== "ISSUE") throw new HttpError(404, "Issue not found in this company.", "issueEntryId");
        if (iss.branchId !== input.branchId) throw new HttpError(400, "The issue belongs to another branch.", "issueEntryId");
        if (!iss.isConfirmed || iss.reversedAt) throw new HttpError(409, `Issue ${iss.entryNumber} is ${iss.reversedAt ? "reversed" : "not confirmed yet"}; only a confirmed issue can ${type === "FINISHED_GOODS" ? "be used for a receipt" : "have goods returned"}.`, "issueEntryId");
        if (type === "FINISHED_GOODS") {
          if (iss.entryDate > entryDate) throw new HttpError(400, `The receipt cannot be dated before the issue it uses (${iss.entryNumber}).`, "entryDate");
          const used = await receiptOfIssue(tx, iss.id, existing?.id ?? null, false);
          if (used) throw new HttpError(409, `Issue ${iss.entryNumber} already has finished goods receipt ${used.n}; one issue feeds one receipt.`, "issueEntryId");
        } else {
          const used = await receiptOfIssue(tx, iss.id, null, true);
          if (used) throw new HttpError(409, `Issue ${iss.entryNumber} was used up by finished goods receipt ${used.n}; goods cannot be returned to it.`, "issueEntryId");
        }
      }
    } else if (type === "PHYSICAL") {
      if (toLocationId) throw new HttpError(400, "A physical count has no destination location.", "toLocationId");
      if (input.direction || input.reason) throw new HttpError(400, "A physical count has no direction or reason.", "direction");
    } else {
      if (toLocationId) throw new HttpError(400, "An adjustment has no destination location.", "toLocationId");
      if (input.direction !== "INCREASE" && input.direction !== "DECREASE") throw new HttpError(400, "Say whether the adjustment increases or decreases stock.", "direction");
      if (!input.reason || !ADJUSTMENT_REASONS.includes(input.reason)) throw new HttpError(400, "Choose the reason for the adjustment.", "reason");
    }
    await assertLocation(tx, input.companyId, locationId, "locationId", type === "TRANSFER" ? "From location" : "Location");
    await assertLocation(tx, input.companyId, toLocationId, "toLocationId", "To location");

    const fy = await resolveFiscalYear(tx, input.companyId, entryDate, input.fiscalYear ?? null);
    const lines = await resolveLines(tx, input.companyId, input.lines, { allowZeroQty: type === "PHYSICAL" });
    if (lines.some((l) => l.productType !== "STOCK")) throw new HttpError(400, `A stock ${word(type)} carries stock items only.`, "lines");
    let costs = input.costs ?? [];
    if (costs.length && type !== "FINISHED_GOODS") throw new HttpError(400, "Only a finished goods receipt has factory costs.", "costs");
    if (costs.length > 50) throw new HttpError(400, "At most 50 factory costs per receipt.", "costs");
    const billIds = costs.filter((c) => c.purchaseBillId).map((c) => Number(c.purchaseBillId));
    if (new Set(billIds).size !== billIds.length) throw new HttpError(400, "The same service bill is listed twice.", "costs");
    const bills = await billCosts(tx, input.companyId, input.branchId, billIds, existing?.id ?? null);
    costs = costs.map((c) => (c.purchaseBillId ? { ...c, amount: bills.get(Number(c.purchaseBillId))!.amount } : c));
    if (costs.length) {
      const ids = [...new Set(costs.map((c) => Number(c.generalLedgerId)))];
      const found = await tx.select({ id: S.generalLedger.id, code: S.generalLedger.code, isActive: S.generalLedger.isActive }).from(S.generalLedger).where(and(eq(S.generalLedger.companyId, input.companyId), inArray(S.generalLedger.id, ids)));
      costs.forEach((c, i) => {
        const g = found.find((x) => x.id === Number(c.generalLedgerId));
        if (!g) throw new HttpError(404, `Factory cost ${i + 1}: ledger not found in this company.`, "costs");
        if (!g.isActive) throw new HttpError(409, `Factory cost ${i + 1}: ledger ${g.code} is not active.`, "costs");
        if (!(toMicro(c.amount) > ZERO)) throw new HttpError(400, `Factory cost ${i + 1}: enter an amount more than zero.`, "costs");
      });
    }
    if (type === "ISSUE_RETURN") await assertReturnable(tx, input.issueEntryId!, existing?.id ?? null, lines.map((l, i) => ({ lineNumber: l.lineNumber, productId: l.productId, qty: fmt(l.qty), batchNo: input.lines[i].batchNo?.trim() || null })));
    let book: Awaited<ReturnType<typeof bookStock>> | null = null;
    if (type === "PHYSICAL") {
      const seen = new Map<string, number>();
      lines.forEach((l, i) => {
        const k = `${l.productId}|${input.lines[i].batchNo?.trim() ?? ""}`, first = seen.get(k);
        if (first) throw new HttpError(400, `Line ${l.lineNumber}: this product${input.lines[i].batchNo?.trim() ? " and batch" : ""} is already counted on line ${first}; enter one total.`, "lines");
        seen.set(k, l.lineNumber);
      });
      book = await bookStock(tx, { companyId: input.companyId, branchId: input.branchId, locationId, asOf: entryDate }, lines.map((l) => l.productId));
    }
    const bomId = input.bomId || null;
    if (bomId) {
      if (type !== "ISSUE") throw new HttpError(400, "Only a stock issue can be loaded from a BOM.", "bomId");
      const [b] = await tx.select({ isActive: S.bom.isActive }).from(S.bom).where(and(eq(S.bom.id, bomId), eq(S.bom.companyId, input.companyId)));
      if (!b) throw new HttpError(404, "BOM not found in this company.", "bomId");
      if (!b.isActive && existing?.bomId !== bomId) throw new HttpError(409, "This BOM is inactive.", "bomId");
      if (!(Number(input.bomQty) > 0 && Number(input.bomQty) < 1e12)) throw new HttpError(400, "Enter the quantity to make.", "bomQty");
    }
    // an unchanged BOM and quantity keep the plan already on the draft
    const plan = !bomId ? null
      : existing?.bomId === bomId && existing.bomPlan && toMicro(existing.bomQty!) === toMicro(input.bomQty!) ? existing.bomPlan
      : await bomPlan(tx, bomId, input.bomQty!);
    const numbered = await numberForSave(tx, {
      companyId: input.companyId, userId: actor.userId, documentType: entryDocType(type), seriesId: input.numberSeriesId, typed: input.entryNumber,
      branchId: input.branchId, fiscalYear: fy.code, existing: existing ? { number: existing.entryNumber, numberSeriesId: existing.numberSeriesId } : null,
    });
    const header = {
      companyId: input.companyId, branchId: input.branchId, entryType: type, entryNumber: numbered.number, numberSeriesId: numbered.seriesId, entryDate, fiscalYear: fy.code,
      locationId, toLocationId, direction: type === "ADJUSTMENT" ? input.direction! : null, reason: type === "ADJUSTMENT" ? input.reason! : null,
      issuedTo: type === "ISSUE" || type === "CONSUMPTION" || type === "ISSUE_RETURN" ? input.issuedTo?.trim() || null : null,
      issueEntryId: type === "ISSUE_RETURN" || type === "FINISHED_GOODS" ? input.issueEntryId! : null,
      remarks: input.remarks?.trim() || null, updatedAt: new Date(),
      bomId, bomQty: bomId ? fmt(toMicro(input.bomQty!), 6) : null, bomPlan: plan,
    };
    let id: number;
    if (existing) {
      id = existing.id;
      await tx.delete(S.stockEntryLine).where(eq(S.stockEntryLine.stockEntryId, id));
      await tx.delete(S.stockEntryCost).where(eq(S.stockEntryCost.stockEntryId, id));
      await tx.update(S.stockEntry).set(header).where(eq(S.stockEntry.id, id));
    } else {
      [{ id }] = await tx.insert(S.stockEntry).values({ ...header, createdBy: actor.userId }).returning({ id: S.stockEntry.id });
    }
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i], src = input.lines[i];
      await tx.insert(S.stockEntryLine).values({
        stockEntryId: id, lineNumber: l.lineNumber, productId: l.productId, altQty: l.altQty === null ? null : fmt(l.altQty), altUnitId: l.altUnitId,
        qty: fmt(l.qty), unitId: l.unitId, batchNo: src.batchNo?.trim() || null, expiryDate: optDate(src.expiryDate, "expiryDate"),
        bookQty: book ? fmt(book.get(`${l.productId}|${src.batchNo?.trim() ?? ""}`)?.qty ?? ZERO) : null,
      });
    }
    for (let i = 0; i < costs.length; i++) {
      await tx.insert(S.stockEntryCost).values({ stockEntryId: id, lineNumber: i + 1, generalLedgerId: Number(costs[i].generalLedgerId), purchaseBillId: costs[i].purchaseBillId ? Number(costs[i].purchaseBillId) : null, amount: fmt(toMicro(costs[i].amount), 6), remarks: costs[i].remarks?.trim() || null });
    }
    return { id, entryNumber: numbered.number, fiscalYear: fy.code };
  });
}

type EntryRow = Awaited<ReturnType<typeof lockEntry>>;
type LineRowDb = typeof S.stockEntryLine.$inferSelect;

// The stock lines a confirmed entry takes out, and the ones it puts in, as the ledger needs them.
function legs(e: EntryRow, lines: LineRowDb[]) {
  const asLine = (l: LineRowDb, locationId: number | null) => ({ id: l.id, lineNumber: l.lineNumber, productId: l.productId, qty: l.qty, locationId, batchNo: l.batchNo, expiryDate: l.expiryDate });
  if (e.entryType === "PHYSICAL") {
    // only the difference moves: a surplus comes in, a shortage goes out
    const diff = lines.map((l) => ({ l, d: toMicro(l.qty) - toMicro(l.bookQty ?? "0") }));
    const side = (up: boolean) => diff.filter((x) => (up ? x.d > ZERO : x.d < ZERO)).map((x) => ({ ...asLine(x.l, e.locationId), qty: fmt(up ? x.d : -x.d) }));
    return { out: side(false), in: side(true) };
  }
  if (e.entryType === "TRANSFER") return { out: lines.map((l) => asLine(l, e.locationId)), in: lines.map((l) => asLine(l, e.toLocationId)) };
  if (e.entryType === "ISSUE_RETURN" || e.entryType === "FINISHED_GOODS") return { out: [], in: lines.map((l) => asLine(l, e.locationId)) }; // goods come into the location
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
    if (e.entryType === "ISSUE_RETURN") {
      const [iss] = await tx.select().from(S.stockEntry).where(eq(S.stockEntry.id, e.issueEntryId!));
      if (!iss?.isConfirmed || iss.reversedAt) throw new HttpError(409, `Issue ${iss?.entryNumber ?? ""} is no longer confirmed; goods cannot be returned to it.`, "issueEntryId");
      await assertReturnable(tx, iss.id, e.id, lines.map((l) => ({ lineNumber: l.lineNumber, productId: l.productId, qty: l.qty, batchNo: l.batchNo })));
      const used = await receiptOfIssue(tx, iss.id, null, true);
      if (used) throw new HttpError(409, `Issue ${iss.entryNumber} was used up by finished goods receipt ${used.n}; goods cannot be returned to it.`, "issueEntryId");
    }
    let costed: Awaited<ReturnType<typeof costBuild>> | null = null;
    if (e.entryType === "FINISHED_GOODS") {
      const [iss] = await tx.select().from(S.stockEntry).where(eq(S.stockEntry.id, e.issueEntryId!));
      if (!iss?.isConfirmed || iss.reversedAt) throw new HttpError(409, `Issue ${iss?.entryNumber ?? ""} is no longer confirmed; the receipt cannot use it.`, "issueEntryId");
      const used = await receiptOfIssue(tx, iss.id, e.id, false);
      if (used) throw new HttpError(409, `Issue ${iss.entryNumber} already has finished goods receipt ${used.n}; one issue feeds one receipt.`, "issueEntryId");
      const costs = await tx.select({ amount: S.stockEntryCost.amount, purchaseBillId: S.stockEntryCost.purchaseBillId }).from(S.stockEntryCost).where(eq(S.stockEntryCost.stockEntryId, id));
      const tagged = costs.filter((c) => c.purchaseBillId).map((c) => c.purchaseBillId!);
      if (tagged.length) await billCosts(tx, e.companyId, e.branchId, tagged, e.id); // still posted, still unused
      costed = await costBuild(tx, iss.id, e.id, lines, costs.map((c) => c.amount));
      if (costed.problem) throw new HttpError(409, costed.problem, "lines");
    }
    if (e.entryType === "ISSUE") {
      // each material is taken at its cost on this date; kept on the line so a receipt made from this issue can cost the goods
      const rates = new Map<number, string | null>();
      for (const l of lines) {
        if (rates.has(l.productId)) continue;
        const v = (await stockValuation(tx, { companyId: e.companyId, branchId: e.branchId, asOf: iso(e.entryDate)!, productId: l.productId })).rows.find((r) => r.productId === l.productId);
        rates.set(l.productId, v && !v.missingCost && !v.negative && Number(v.rate) >= 0 ? v.rate : null);
      }
      for (const l of lines) await tx.update(S.stockEntryLine).set({ consumedRate: rates.get(l.productId) ?? null }).where(eq(S.stockEntryLine.id, l.id));
    }
    if (costed) for (const l of lines) await tx.update(S.stockEntryLine).set({ unitCost: fmt(costed.unitCost!, 6) }).where(eq(S.stockEntryLine.id, l.id));
    if (e.entryType === "PHYSICAL") {
      // the books may have changed since the draft was saved: compare with what they hold now, as on the count date
      const book = await bookStock(tx, { companyId: e.companyId, branchId: e.branchId, locationId: e.locationId, asOf: e.entryDate }, lines.map((l) => l.productId));
      for (const l of lines) {
        l.bookQty = fmt(book.get(`${l.productId}|${l.batchNo ?? ""}`)?.qty ?? ZERO);
        await tx.update(S.stockEntryLine).set({ bookQty: l.bookQty }).where(eq(S.stockEntryLine.id, l.id));
      }
    }
    const g = legs(e, lines);
    if (g.out.length) {
      const rule = (await entryControlsOf(tx, e.companyId))[entryDocType(e.entryType)].zeroStock.rule;
      await assertStockCovers(tx, { companyId: e.companyId, branchId: e.branchId }, g.out, (message) => ruleOutcome(rule, opts.acknowledge, message, "lines"));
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
    if (e.entryType === "ISSUE") {
      const [r] = await tx.select({ n: S.stockEntry.entryNumber }).from(S.stockEntry).where(and(eq(S.stockEntry.issueEntryId, id), eq(S.stockEntry.entryType, "ISSUE_RETURN"), eq(S.stockEntry.isConfirmed, true), sql`${S.stockEntry.reversedAt} is null`)).limit(1);
      if (r) throw new HttpError(409, `Return ${r.n} stands against this issue; reverse the return first.`);
      const used = await receiptOfIssue(tx, id, null, true);
      if (used) throw new HttpError(409, `Finished goods receipt ${used.n} was made from this issue; reverse the receipt first.`);
    }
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
    let costing = null as null | { issueEntryNumber: string | null; materials: string; factory: string; total: string; unitCost: string | null; problem: string | null };
    const costRows = e.entryType === "FINISHED_GOODS"
      ? await tx.select({ id: S.stockEntryCost.id, lineNumber: S.stockEntryCost.lineNumber, generalLedgerId: S.stockEntryCost.generalLedgerId, purchaseBillId: S.stockEntryCost.purchaseBillId, billNo: S.purchaseBill.invoiceNumber, amount: S.stockEntryCost.amount, remarks: S.stockEntryCost.remarks, code: S.generalLedger.code, name: S.generalLedger.name })
        .from(S.stockEntryCost).innerJoin(S.generalLedger, eq(S.generalLedger.id, S.stockEntryCost.generalLedgerId)).leftJoin(S.purchaseBill, eq(S.purchaseBill.id, S.stockEntryCost.purchaseBillId)).where(eq(S.stockEntryCost.stockEntryId, id)).orderBy(asc(S.stockEntryCost.lineNumber))
      : [];
    if (e.entryType === "FINISHED_GOODS" && e.issueEntryId) {
      const c = await costBuild(tx, e.issueEntryId, e.id, lines, costRows.map((r) => r.amount));
      costing = { issueEntryNumber: null, materials: fmt(c.materials, 2), factory: fmt(c.factory, 2), total: fmt(c.total, 2), unitCost: c.unitCost === null ? null : fmt(c.unitCost, 6), problem: c.problem };
    }
    return {
      ...e, costs: costRows.map((r) => ({ ...r, amount: fmt(toMicro(r.amount), 2) })), costing, entryDate: iso(e.entryDate), state: stateOf(e), reversedAt: e.reversedAt ? e.reversedAt.toISOString() : null,
      locationName: e.locationId ? names.get(e.locationId) ?? null : null, toLocationName: e.toLocationId ? names.get(e.toLocationId) ?? null : null,
      issueEntryNumber: e.issueEntryId ? (await tx.select({ n: S.stockEntry.entryNumber }).from(S.stockEntry).where(eq(S.stockEntry.id, e.issueEntryId)))[0]?.n ?? null : null,
      lines: lines.map((l) => ({ ...l, expiryDate: iso(l.expiryDate) })),
    };
  });
}

// Confirmed, not reversed issues of a branch that still have goods to return, with what is left per product and batch (the return screen offers these).
export function listOpenIssues(companyId: number, branchId: number, opts: Opts = {}) {
  return inTx(opts.tx, async (tx) => {
    const E = S.stockEntry;
    const issues = await tx.select({ id: E.id, entryNumber: E.entryNumber, entryDate: E.entryDate, locationId: E.locationId, issuedTo: E.issuedTo })
      .from(E).where(and(eq(E.companyId, companyId), eq(E.branchId, branchId), eq(E.entryType, "ISSUE"), eq(E.isConfirmed, true), sql`${E.reversedAt} is null`)).orderBy(desc(E.entryDate), desc(E.id)).limit(200);
    const out = [];
    for (const i of issues) {
      if (await receiptOfIssue(tx, i.id, null, true)) continue; // already turned into finished goods
      const bal = await issueBalance(tx, i.id, null);
      const lines = [...bal.values()].map((b) => ({ productId: b.productId, batchNo: b.batchNo, issued: fmt(b.issued), returned: fmt(b.returned), remaining: fmt(b.issued - b.returned > ZERO ? b.issued - b.returned : ZERO) })).filter((l) => Number(l.remaining) > 0);
      if (!lines.length) continue;
      const exp = await tx.select({ productId: S.stockEntryLine.productId, batchNo: S.stockEntryLine.batchNo, expiryDate: S.stockEntryLine.expiryDate, unitId: S.stockEntryLine.unitId }).from(S.stockEntryLine).where(eq(S.stockEntryLine.stockEntryId, i.id));
      out.push({ ...i, entryDate: iso(i.entryDate), lines: lines.map((l) => { const x = exp.find((r) => r.productId === l.productId && r.batchNo === l.batchNo); return { ...l, unitId: x?.unitId ?? null, expiryDate: iso(x?.expiryDate) }; }) });
    }
    return out;
  });
}

// Issues a finished goods receipt can use: confirmed, not reversed, and not already used by another receipt. Each comes with the materials it still holds and what they cost.
export function listIssuesForReceipt(companyId: number, branchId: number, exceptReceiptId: number | null, opts: Opts = {}) {
  return inTx(opts.tx, async (tx) => {
    const E = S.stockEntry;
    const issues = await tx.select({ id: E.id, entryNumber: E.entryNumber, entryDate: E.entryDate, locationId: E.locationId, issuedTo: E.issuedTo, madeProductId: S.bom.productId, madeQty: E.bomQty })
      .from(E).leftJoin(S.bom, eq(S.bom.id, E.bomId))
      .where(and(eq(E.companyId, companyId), eq(E.branchId, branchId), eq(E.entryType, "ISSUE"), eq(E.isConfirmed, true), sql`${E.reversedAt} is null`)).orderBy(desc(E.entryDate), desc(E.id)).limit(200);
    const out = [];
    for (const i of issues) {
      if (await receiptOfIssue(tx, i.id, exceptReceiptId, false)) continue;
      const c = await costBuild(tx, i.id, null, [], []);
      const bal = await issueBalance(tx, i.id, null);
      const rows = await tx.select({ productId: S.stockEntryLine.productId, consumedRate: S.stockEntryLine.consumedRate }).from(S.stockEntryLine).where(eq(S.stockEntryLine.stockEntryId, i.id));
      const lines = [...bal.values()].filter((b) => b.issued - b.returned > ZERO).map((b) => ({ productId: b.productId, batchNo: b.batchNo, qty: fmt(b.issued - b.returned), rate: rows.find((r) => r.productId === b.productId)?.consumedRate ?? null }));
      if (lines.length) out.push({ ...i, entryDate: iso(i.entryDate), materials: fmt(c.materials, 2), unknownCost: !!c.problem && c.materials === ZERO ? true : lines.some((l) => l.rate === null), lines });
    }
    return out;
  });
}

// Ledgers a factory cost can be booked against: active expense ledgers (not cash/bank, not customer or supplier ledgers).
export function listCostLedgers(companyId: number, opts: Opts = {}) {
  return inTx(opts.tx, async (tx) => {
    const G = S.generalLedger;
    return tx.select({ id: G.id, code: G.code, name: G.name }).from(G).innerJoin(S.accountGroup, eq(S.accountGroup.id, G.accountGroupId))
      .where(and(eq(G.companyId, companyId), eq(G.isActive, true), eq(G.isCashOrBank, false), eq(G.glType, "OTHER"), eq(S.accountGroup.type, "EXPENSE"))).orderBy(asc(G.code));
  });
}

// Service bills that can be tagged to a receipt as factory costs (see billCosts): posted, not reversed, plain service bills nobody else has used.
export function listCostBills(companyId: number, branchId: number, exceptReceiptId: number | null, opts: Opts = {}) {
  return inTx(opts.tx, async (tx) => {
    const B = S.purchaseBill;
    const rows = await tx.select({ id: B.id, invoiceNumber: B.invoiceNumber, vendorInvoiceNo: B.vendorInvoiceNo, invoiceDate: B.invoiceDate, amount: serviceCost, vendor: S.generalLedger.name,
      ledgerId: sql<number | null>`(select coalesce(sd."purchaseGLId", nd."purchaseGLId") from "PurchaseBillLine" l left join "ServiceDetail" sd on sd."productId" = l."productId" left join "NonStockDetail" nd on nd."productId" = l."productId" where l."purchaseBillId" = ${B.id} order by l."lineNumber" limit 1)` })
      .from(B).innerJoin(S.generalLedger, eq(S.generalLedger.id, B.vendorGLId))
      .where(and(eq(B.companyId, companyId), eq(B.branchId, branchId), eq(B.isPosted, true), eq(B.purchaseType, "SERVICE_PURCHASE_OTHERS"),
        sql`${B.reversalOfId} is null and ${B.mainBillId} is null and ${B.returnOfBillId} is null and ${B.importCostForBillId} is null and ${serviceCost}::numeric > 0`,
        sql`not exists (select 1 from "PurchaseBill" r where r."reversalOfId" = ${B.id} and r."isPosted")`,
        sql`not exists (select 1 from "StockEntryCost" c join "StockEntry" e on e.id = c."stockEntryId" where c."purchaseBillId" = ${B.id} and e."reversedAt" is null ${exceptReceiptId ? sql`and e.id <> ${exceptReceiptId}` : sql``})`))
      .orderBy(desc(B.invoiceDate), desc(B.id)).limit(200);
    return rows.map((r) => ({ ...r, invoiceDate: iso(r.invoiceDate), amount: fmt(toMicro(r.amount), 2) }));
  });
}
