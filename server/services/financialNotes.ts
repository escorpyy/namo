import { and, desc, eq, ilike, ne, or, sql, type SQL, inArray } from "drizzle-orm";
import { db } from "../db";
import * as S from "../db/schema";
import { HttpError } from "../routes/_util";
import { getJournalVoucher, postJournalVoucher, reverseJournalVoucher, saveJournalVoucher } from "./journalVoucher";
import { openDocuments, settlementsOf, writeSettlements, type SettlementInput } from "./billSettlement";
import { guardPeriod, type LockOverride } from "./periodLock";
import { type Actor, type Opts, type Tx, assertBranch, inActorTx, parseDate, resolveFiscalYear, today } from "./purchase/common";
import { ZERO, fmt, toMicro, type Micro } from "./purchase/money";

export type FinancialNoteKind = "CREDIT" | "DEBIT";
export type FinancialNoteLineInput = { generalLedgerId: number; amount: string | number; narration?: string | null };
export type FinancialNoteInput = {
  companyId: number; branchId: number; kind: FinancialNoteKind; noteDate?: string | Date; fiscalYear?: string;
  partyGLId: number; subLedgerId?: number | null; partyReferenceNo?: string | null; reason: string;
  lines: FinancialNoteLineInput[]; allocations?: { documentId: number; amount: string | number }[];
};
type LockOpts = { lockOverride?: LockOverride | null };
const iso = (d: Date | null | undefined) => d ? d.toISOString().slice(0, 10) : null;
const money = (v: unknown) => fmt(toMicro(v as string | number), 2);
const settlementKind = (kind: FinancialNoteKind) => kind === "CREDIT" ? "SALES_INVOICE" as const : "PURCHASE_BILL" as const;
const noteLabel = (kind: FinancialNoteKind) => kind === "CREDIT" ? "Credit note" : "Debit note";
const partyLabel = (kind: FinancialNoteKind) => kind === "CREDIT" ? "customer" : "vendor";

function amount(v: unknown, label: string, field: string): Micro {
  let n: Micro;
  try { n = toMicro(v as string | number); } catch { throw new HttpError(400, `${label} must be a valid amount.`, field); }
  if (n <= ZERO) throw new HttpError(400, `${label} must be more than zero.`, field);
  if (n % 10_000n !== ZERO) throw new HttpError(400, `${label} can have at most 2 decimal places.`, field);
  return n;
}

async function assertParty(tx: Tx, companyId: number, kind: FinancialNoteKind, partyGLId: number, subLedgerId: number | null) {
  const [gl] = await tx.select().from(S.generalLedger).where(and(eq(S.generalLedger.id, partyGLId), eq(S.generalLedger.companyId, companyId)));
  const expected = kind === "CREDIT" ? "CUSTOMER" : "VENDOR";
  if (!gl) throw new HttpError(404, `The ${partyLabel(kind)} ledger was not found in this company.`, "partyGLId");
  if (!gl.isActive) throw new HttpError(409, `The ${partyLabel(kind)} ledger is inactive.`, "partyGLId");
  if (gl.glType !== expected) throw new HttpError(400, `Choose an active ${partyLabel(kind)} ledger.`, "partyGLId");
  if (gl.isCashOrBank) throw new HttpError(400, "A cash/bank ledger cannot be used as the note party.", "partyGLId");
  if (gl.requiresSubLedger && !subLedgerId) throw new HttpError(400, `Choose the ${partyLabel(kind)} sub-ledger.`, "subLedgerId");
  if (subLedgerId) {
    const [sub] = await tx.select().from(S.subLedger).where(and(eq(S.subLedger.id, subLedgerId), eq(S.subLedger.generalLedgerId, gl.id)));
    if (!sub || !sub.isActive) throw new HttpError(400, `Choose an active sub-ledger belonging to this ${partyLabel(kind)}.`, "subLedgerId");
  }
  return gl;
}

async function noteById(tx: Tx, id: number, companyId: number, lock = false) {
  let query = tx.select().from(S.financialNote).where(and(eq(S.financialNote.id, id), eq(S.financialNote.companyId, companyId)));
  if (lock) query = query.for("update") as typeof query;
  const [note] = await query;
  if (!note) throw new HttpError(404, "Financial note not found.");
  return note;
}

export function createFinancialNote(input: FinancialNoteInput, actor: Actor, opts: Opts & LockOpts = {}) {
  const reason = String(input.reason ?? "").trim();
  return inActorTx({ ...actor, reason: reason || undefined }, opts.tx, async (tx) => {
    if (input.kind !== "CREDIT" && input.kind !== "DEBIT") throw new HttpError(400, "kind must be CREDIT or DEBIT.", "kind");
    if (reason.length < 3 || reason.length > 200) throw new HttpError(400, "Give a reason of 3 to 200 characters.", "reason");
    const partyReferenceNo = input.partyReferenceNo?.trim() || null;
    if (partyReferenceNo && partyReferenceNo.length > 40) throw new HttpError(400, "The party's reference number can be at most 40 characters.", "partyReferenceNo");
    if (!Array.isArray(input.lines) || input.lines.length < 1 || input.lines.length > 100) throw new HttpError(400, "Enter between 1 and 100 adjustment lines.", "lines");
    if (input.allocations && (!Array.isArray(input.allocations) || input.allocations.length > 100)) throw new HttpError(400, "Choose at most 100 invoice or bill applications.", "allocations");

    await assertBranch(tx, input.companyId, input.branchId);
    const date = input.noteDate ? parseDate(input.noteDate, "noteDate") : today();
    await guardPeriod(tx, input.companyId, [date], opts.lockOverride, "noteDate");
    const fy = await resolveFiscalYear(tx, input.companyId, date, input.fiscalYear ?? null);
    const party = await assertParty(tx, input.companyId, input.kind, Number(input.partyGLId), input.subLedgerId ? Number(input.subLedgerId) : null);

    let total = ZERO;
    const lines: { generalLedgerId: number; debit: string; credit: string; narration: string }[] = [];
    for (const [i, raw] of input.lines.entries()) {
      const lineAmount = amount(raw.amount, `Line ${i + 1}`, `lines.${i}.amount`);
      const glId = Number(raw.generalLedgerId);
      if (!Number.isSafeInteger(glId) || glId <= 0 || glId === party.id) throw new HttpError(400, `Line ${i + 1}: choose a different adjustment ledger.`, `lines.${i}.generalLedgerId`);
      const [adjustment] = await tx.select({ id: S.generalLedger.id, glType: S.generalLedger.glType, requiresSubLedger: S.generalLedger.requiresSubLedger })
        .from(S.generalLedger).where(and(eq(S.generalLedger.id, glId), eq(S.generalLedger.companyId, input.companyId), eq(S.generalLedger.isActive, true), eq(S.generalLedger.isCashOrBank, false)));
      if (!adjustment || adjustment.requiresSubLedger || adjustment.glType === "CUSTOMER" || adjustment.glType === "VENDOR")
        throw new HttpError(400, `Line ${i + 1}: choose an active non-cash adjustment ledger that is not a customer/vendor control account and does not require a sub-ledger.`, `lines.${i}.generalLedgerId`);
      const narration = String(raw.narration ?? "").trim() || `${noteLabel(input.kind)}: ${reason}`;
      if (narration.length > 500) throw new HttpError(400, `Line ${i + 1}: narration can be at most 500 characters.`, `lines.${i}.narration`);
      total += lineAmount;
      lines.push({ generalLedgerId: glId, debit: input.kind === "CREDIT" ? fmt(lineAmount, 2) : "0", credit: input.kind === "DEBIT" ? fmt(lineAmount, 2) : "0", narration });
    }
    if (total <= ZERO) throw new HttpError(400, "The note total must be more than zero.", "lines");

    const glLine = {
      generalLedgerId: party.id, subLedgerId: input.subLedgerId ?? null,
      debit: input.kind === "DEBIT" ? fmt(total, 2) : "0", credit: input.kind === "CREDIT" ? fmt(total, 2) : "0",
      narration: `${noteLabel(input.kind)}${partyReferenceNo ? ` / ${partyReferenceNo}` : ""}`.slice(0, 500),
    };
    const settlementType = settlementKind(input.kind);
    const allocations: SettlementInput[] = (input.allocations ?? []).map((a, i) => ({
      kind: settlementType, documentId: Number(a.documentId), amount: a.amount,
    }));
    const allocatedByDocument = new Map<number, Micro>();
    let applied = ZERO;
    for (const [i, allocation] of allocations.entries()) {
      if (!Number.isSafeInteger(allocation.documentId) || allocation.documentId <= 0) throw new HttpError(400, `Choose a valid invoice or bill for application ${i + 1}.`, `allocations.${i}.documentId`);
      if (allocatedByDocument.has(allocation.documentId)) throw new HttpError(400, "Each invoice or bill can be selected only once.", "allocations");
      const value = amount(allocation.amount, `Application ${i + 1}`, `allocations.${i}.amount`);
      allocatedByDocument.set(allocation.documentId, value);
      applied += value;
    }
    if (applied > total) throw new HttpError(409, "The amount applied cannot exceed the note total.", "allocations");
    if (allocations.length) {
      const open = new Map((await openDocuments(tx, { companyId: input.companyId, kind: settlementType, generalLedgerId: party.id, subLedgerId: input.subLedgerId ?? undefined })).map((d) => [d.id, d]));
      for (const [documentId, allocated] of allocatedByDocument) {
        const doc = open.get(documentId);
        if (!doc) throw new HttpError(409, "An application target is not an open invoice or bill for this party.", "allocations");
        if (allocated > toMicro(doc.outstanding)) throw new HttpError(409, `The amount applied to ${doc.number} exceeds its outstanding amount.`, "allocations");
        if (doc.date > iso(date)!) throw new HttpError(400, "A note cannot be applied to an invoice or bill dated after the note.", "allocations");
      }
    }

    // The note and its application are created atomically with the balanced, posted journal voucher.
    const saved = await saveJournalVoucher({
      companyId: input.companyId, branchId: input.branchId, voucherDate: date, fiscalYear: fy.code,
      remarks: `${noteLabel(input.kind)}${partyReferenceNo ? ` / ${partyReferenceNo}` : ""}: ${reason}`.slice(0, 1024),
      lines: [...lines, glLine], settlements: allocations,
    }, actor, { tx, lockOverride: opts.lockOverride });
    const posted = await postJournalVoucher(saved.id, input.companyId, actor, { tx, lockOverride: opts.lockOverride });
    const prefix = input.kind === "CREDIT" ? "CN" : "DN";
    const noteNumber = `${prefix}-${String(saved.id).padStart(8, "0")}`.slice(0, 30);
    const [created] = await tx.insert(S.financialNote).values({
      companyId: input.companyId, branchId: input.branchId, kind: input.kind, noteNumber, noteDate: date, fiscalYear: fy.code,
      partyGLId: party.id, subLedgerId: input.subLedgerId ?? null, partyReferenceNo, reason, totalAmount: fmt(total, 2),
      journalVoucherId: saved.id, createdBy: actor.userId,
    }).returning({ id: S.financialNote.id });
    return { id: created.id, noteNumber, kind: input.kind, journalVoucherId: saved.id, voucherNumber: posted.voucherNumber, totalAmount: fmt(total, 2), appliedAmount: fmt(applied, 2), availableAmount: fmt(total - applied, 2) };
  });
}

export async function listFinancialNotes(f: { companyId: number; branchId?: number; fiscalYear?: string; kind?: FinancialNoteKind }) {
  const N = S.financialNote;
  const reversed = sql<boolean>`exists (select 1 from "JournalVoucher" r where r."reversalOfId" = ${N.journalVoucherId} and r."isPosted")`;
  const rows = await db.select({
    id: N.id, kind: N.kind, noteNumber: N.noteNumber, noteDate: N.noteDate, fiscalYear: N.fiscalYear, partyGLId: N.partyGLId,
    partyCode: S.generalLedger.code, partyName: S.generalLedger.name, subLedgerId: N.subLedgerId, subLedgerName: S.subLedger.name,
    partyReferenceNo: N.partyReferenceNo, reason: N.reason, totalAmount: N.totalAmount, journalVoucherId: N.journalVoucherId,
    voucherNumber: S.journalVoucher.voucherNumber, reversed,
    appliedAmount: sql<string>`coalesce((select sum(bs.amount) from "BillSettlement" bs where bs."journalVoucherId" = ${N.journalVoucherId}), 0)::text`,
  }).from(N)
    .innerJoin(S.generalLedger, eq(S.generalLedger.id, N.partyGLId))
    .leftJoin(S.subLedger, eq(S.subLedger.id, N.subLedgerId))
    .innerJoin(S.journalVoucher, eq(S.journalVoucher.id, N.journalVoucherId))
    .where(and(eq(N.companyId, f.companyId), f.branchId ? eq(N.branchId, f.branchId) : undefined, f.fiscalYear ? eq(N.fiscalYear, f.fiscalYear) : undefined, f.kind ? eq(N.kind, f.kind) : undefined))
    .orderBy(desc(N.noteDate), desc(N.id)).limit(500);
  return rows.map((r) => {
    const total = toMicro(r.totalAmount), applied = toMicro(r.appliedAmount);
    return {
      ...r, noteDate: iso(r.noteDate), totalAmount: fmt(total, 2), appliedAmount: fmt(applied, 2), availableAmount: fmt(total > applied ? total - applied : ZERO, 2),
      state: r.reversed ? "REVERSED" as const : "POSTED" as const,
    };
  });
}

export type FinancialNoteRegisterFilter = {
  companyId: number; branchId?: number | number[]; kind: FinancialNoteKind; from?: string; to?: string; partyGLId?: number; subLedgerId?: number;
  adjustmentGLId?: number; status?: string; search?: string; limit?: number; offset?: number;
};

export async function financialNoteRegister(f: FinancialNoteRegisterFilter) {
  const N = S.financialNote;
  const reversed = sql<boolean>`exists (select 1 from "JournalVoucher" r where r."reversalOfId" = ${N.journalVoucherId} and r."isPosted")`;
  const applied = sql<string>`coalesce((select sum(bs.amount) from "BillSettlement" bs where bs."journalVoucherId" = ${N.journalVoucherId}), 0)::text`;
  const where: (SQL | undefined)[] = [eq(N.companyId, f.companyId), f.branchId ? inArray(N.branchId, [f.branchId].flat()) : undefined, eq(N.kind, f.kind)];
  if (f.from) where.push(sql`${N.noteDate} >= ${f.from}::date`);
  if (f.to) where.push(sql`${N.noteDate} <= ${f.to}::date`);
  if (f.partyGLId) where.push(eq(N.partyGLId, f.partyGLId));
  if (f.subLedgerId) where.push(eq(N.subLedgerId, f.subLedgerId));
  if (f.adjustmentGLId) where.push(sql`exists (select 1 from "JournalVoucherLine" l where l."journalVoucherId" = ${N.journalVoucherId} and l."generalLedgerId" = ${f.adjustmentGLId} and l."generalLedgerId" <> ${N.partyGLId})`);
  if (f.status) {
    if (f.status === "REVERSED") where.push(reversed);
    else if (f.status === "POSTED") where.push(sql`not ${reversed}`);
    else throw new HttpError(400, `Unknown financial note status ${f.status}.`, "status");
  }
  if (f.search?.trim()) {
    const value = `%${f.search.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push(or(ilike(N.noteNumber, value), ilike(N.partyReferenceNo, value), ilike(N.reason, value), ilike(S.journalVoucher.voucherNumber, value)));
  }
  const limit = Math.min(Math.max(Math.trunc(f.limit ?? 100), 1), 500);
  const offset = Math.min(Math.max(Math.trunc(f.offset ?? 0), 0), 1_000_000_000);
  return db.transaction(async (tx) => {
    const condition = and(...where);
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(N)
      .innerJoin(S.generalLedger, eq(S.generalLedger.id, N.partyGLId))
      .leftJoin(S.subLedger, eq(S.subLedger.id, N.subLedgerId))
      .innerJoin(S.journalVoucher, eq(S.journalVoucher.id, N.journalVoucherId)).where(condition);
    const [totals] = await tx.select({
      totalAmount: sql<string>`coalesce(sum(${N.totalAmount}), 0)::text`,
      appliedAmount: sql<string>`coalesce(sum((${applied})::numeric), 0)::text`,
    }).from(N).innerJoin(S.generalLedger, eq(S.generalLedger.id, N.partyGLId))
      .leftJoin(S.subLedger, eq(S.subLedger.id, N.subLedgerId))
      .innerJoin(S.journalVoucher, eq(S.journalVoucher.id, N.journalVoucherId)).where(condition);
    const rows = await tx.select({
      id: N.id, kind: N.kind, noteNumber: N.noteNumber, noteDate: N.noteDate, fiscalYear: N.fiscalYear, partyGLId: N.partyGLId,
      partyCode: S.generalLedger.code, partyName: S.generalLedger.name, subLedgerId: N.subLedgerId,
      subLedgerCode: S.subLedger.code, subLedgerName: S.subLedger.name, partyReferenceNo: N.partyReferenceNo, reason: N.reason,
      totalAmount: N.totalAmount, voucherNumber: S.journalVoucher.voucherNumber, journalVoucherId: N.journalVoucherId,
      appliedAmount: applied, reversed,
    }).from(N).innerJoin(S.generalLedger, eq(S.generalLedger.id, N.partyGLId))
      .leftJoin(S.subLedger, eq(S.subLedger.id, N.subLedgerId))
      .innerJoin(S.journalVoucher, eq(S.journalVoucher.id, N.journalVoucherId)).where(condition)
      .orderBy(desc(N.noteDate), desc(N.id)).limit(limit).offset(offset);
    const totalAmount = toMicro(totals?.totalAmount), appliedAmount = toMicro(totals?.appliedAmount);
    return {
      total: n, limit, offset,
      summary: { totalAmount: fmt(totalAmount, 2), appliedAmount: fmt(appliedAmount, 2), availableAmount: fmt(totalAmount > appliedAmount ? totalAmount - appliedAmount : ZERO, 2) },
      rows: rows.map((r) => {
        const total = toMicro(r.totalAmount), paid = toMicro(r.appliedAmount);
        return {
          ...r, noteDate: iso(r.noteDate), totalAmount: fmt(total, 2), appliedAmount: fmt(paid, 2),
          availableAmount: fmt(total > paid ? total - paid : ZERO, 2), state: r.reversed ? "REVERSED" as const : "POSTED" as const,
        };
      }),
    };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

export async function getFinancialNote(id: number, companyId: number) {
  return db.transaction(async (tx) => {
    const [row] = await tx.select({ note: S.financialNote, partyCode: S.generalLedger.code, partyName: S.generalLedger.name, subLedgerCode: S.subLedger.code, subLedgerName: S.subLedger.name })
      .from(S.financialNote).innerJoin(S.generalLedger, eq(S.generalLedger.id, S.financialNote.partyGLId))
      .leftJoin(S.subLedger, eq(S.subLedger.id, S.financialNote.subLedgerId))
      .where(and(eq(S.financialNote.id, id), eq(S.financialNote.companyId, companyId)));
    if (!row) throw new HttpError(404, "Financial note not found.");
    const voucher = await getJournalVoucher(row.note.journalVoucherId, companyId, tx);
    const allocations = await settlementsOf(tx, row.note.journalVoucherId, "JOURNAL");
    const total = toMicro(row.note.totalAmount), applied = allocations.reduce((sum, a) => sum + toMicro(a.amount), ZERO);
    const original = voucher.lines.find((l) => l.generalLedgerId === row.note.partyGLId && l.subLedgerId === row.note.subLedgerId);
    return {
      id: row.note.id, companyId: row.note.companyId, branchId: row.note.branchId, kind: row.note.kind, noteNumber: row.note.noteNumber,
      noteDate: iso(row.note.noteDate), fiscalYear: row.note.fiscalYear, partyGLId: row.note.partyGLId, partyCode: row.partyCode, partyName: row.partyName,
      subLedgerId: row.note.subLedgerId, subLedgerCode: row.subLedgerCode, subLedgerName: row.subLedgerName,
      partyReferenceNo: row.note.partyReferenceNo, reason: row.note.reason, totalAmount: fmt(total, 2), appliedAmount: fmt(applied, 2),
      availableAmount: fmt(total > applied ? total - applied : ZERO, 2), journalVoucherId: voucher.id, voucherNumber: voucher.voucherNumber,
      reversedBy: voucher.reversedBy, state: voucher.state, reversible: voucher.state === "POSTED",
      lines: voucher.lines.filter((l) => l.generalLedgerId !== row.note.partyGLId).map((l) => ({ generalLedgerId: l.generalLedgerId, glCode: l.glCode, glName: l.glName, amount: fmt(toMicro(l.debit) + toMicro(l.credit), 2), narration: l.narration, debit: l.debit, credit: l.credit })),
      allocations, partySide: original ? (row.note.kind === "CREDIT" ? "CREDIT" : "DEBIT") : null,
    };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

export function applyFinancialNote(id: number, companyId: number, actor: Actor, input: { reason: string; allocations: { documentId: number; amount: string | number }[] }, opts: Opts & LockOpts = {}) {
  const reason = String(input.reason ?? "").trim();
  return inActorTx({ ...actor, reason }, opts.tx, async (tx) => {
    if (reason.length < 3 || reason.length > 200) throw new HttpError(400, "Give a reason of 3 to 200 characters for changing note applications.", "reason");
    const note = await noteById(tx, id, companyId, true);
    const voucher = await getJournalVoucher(note.journalVoucherId, companyId, tx);
    if (voucher.state !== "POSTED") throw new HttpError(409, "A reversed note cannot be applied.");
    const docKind = settlementKind(note.kind as FinancialNoteKind);
    if (!Array.isArray(input.allocations) || input.allocations.length > 100) throw new HttpError(400, "Choose at most 100 invoice or bill applications.", "allocations");
    const applications: SettlementInput[] = input.allocations.map((a) => ({ kind: docKind, documentId: Number(a.documentId), amount: a.amount }));
    const allocatedByDocument = new Map<number, Micro>();
    let total = ZERO;
    for (const [i, application] of applications.entries()) {
      if (!Number.isSafeInteger(application.documentId) || application.documentId <= 0) throw new HttpError(400, `Choose a valid invoice or bill for application ${i + 1}.`, `allocations.${i}.documentId`);
      if (allocatedByDocument.has(application.documentId)) throw new HttpError(400, "Each invoice or bill can be selected only once.", "allocations");
      const value = amount(application.amount, `Application ${i + 1}`, `allocations.${i}.amount`);
      allocatedByDocument.set(application.documentId, value);
      total += value;
    }
    if (total > toMicro(note.totalAmount)) throw new HttpError(409, "Applied amounts cannot exceed the note total.", "allocations");
    const date = parseDate(note.noteDate, "noteDate");
    await guardPeriod(tx, companyId, [date], opts.lockOverride, "noteDate");
    await tx.execute(sql`select set_config('namo.change_reason', ${reason}, true)`);
    const open = new Map((await openDocuments(tx, { companyId, kind: docKind, generalLedgerId: note.partyGLId, subLedgerId: note.subLedgerId ?? undefined })).map((d) => [d.id, d]));
    for (const [documentId, allocated] of allocatedByDocument) {
      const doc = open.get(documentId);
      if (!doc) throw new HttpError(409, "An application target is not an open invoice or bill for this party.", "allocations");
      if (allocated > toMicro(doc.outstanding)) throw new HttpError(409, `The amount applied to ${doc.number} exceeds its outstanding amount.`, "allocations");
      if (doc.date > iso(date)!) throw new HttpError(400, "A note cannot be applied to an invoice or bill dated after the note.", "allocations");
    }
    await writeSettlements(tx, { voucherId: note.journalVoucherId, companyId, source: "JOURNAL", settlements: applications });
    return { id, appliedAmount: fmt(total, 2), availableAmount: fmt(toMicro(note.totalAmount) - total, 2) };
  });
}

export function reverseFinancialNote(id: number, companyId: number, actor: Actor, input: { date?: string | Date; reason: string }, opts: Opts & LockOpts = {}) {
  const reason = String(input.reason ?? "").trim();
  return inActorTx({ ...actor, reason }, opts.tx, async (tx) => {
    if (reason.length < 3 || reason.length > 200) throw new HttpError(400, "Give a reason of 3 to 200 characters for reversing this note.", "reason");
    const note = await noteById(tx, id, companyId, true);
    return reverseJournalVoucher(note.journalVoucherId, companyId, actor, { tx, date: input.date || today(), reason, lockOverride: opts.lockOverride, internalSource: true });
  });
}

export async function financialNoteLookups(companyId: number, kind: FinancialNoteKind) {
  return db.transaction(async (tx) => {
    const parties = await tx.select({ id: S.generalLedger.id, code: S.generalLedger.code, name: S.generalLedger.name, requiresSubLedger: S.generalLedger.requiresSubLedger, isActive: S.generalLedger.isActive })
      .from(S.generalLedger).where(and(eq(S.generalLedger.companyId, companyId), eq(S.generalLedger.glType, kind === "CREDIT" ? "CUSTOMER" : "VENDOR"), eq(S.generalLedger.isCashOrBank, false))).orderBy(S.generalLedger.code);
    const ids = parties.map((p) => p.id);
    const subLedgers = ids.length ? await tx.select({ id: S.subLedger.id, code: S.subLedger.code, name: S.subLedger.name, generalLedgerId: S.subLedger.generalLedgerId, isActive: S.subLedger.isActive })
      .from(S.subLedger).where(sql`${S.subLedger.generalLedgerId} in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})`).orderBy(S.subLedger.code) : [];
    const ledgers = await tx.select({ id: S.generalLedger.id, code: S.generalLedger.code, name: S.generalLedger.name, requiresSubLedger: S.generalLedger.requiresSubLedger, isActive: S.generalLedger.isActive })
      .from(S.generalLedger).where(and(eq(S.generalLedger.companyId, companyId), eq(S.generalLedger.isCashOrBank, false), eq(S.generalLedger.isActive, true), eq(S.generalLedger.requiresSubLedger, false), ne(S.generalLedger.glType, "CUSTOMER"), ne(S.generalLedger.glType, "VENDOR"))).orderBy(S.generalLedger.code);
    const fiscalYears = await tx.select({ code: S.fiscalYear.code, startDate: S.fiscalYear.startDate, endDate: S.fiscalYear.endDate, isActive: S.fiscalYear.isActive, isClosed: S.fiscalYear.isClosed, isCurrent: S.fiscalYear.isCurrent })
      .from(S.fiscalYear).where(eq(S.fiscalYear.companyId, companyId)).orderBy(desc(S.fiscalYear.startDate));
    return { parties, subLedgers, ledgers, fiscalYears: fiscalYears.map((y) => ({ ...y, startDate: iso(y.startDate), endDate: iso(y.endDate) })) };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

export async function financialNoteOpenDocuments(companyId: number, kind: FinancialNoteKind, partyGLId: number, subLedgerId?: number | null) {
  const partyKind = kind === "CREDIT" ? "SALES_INVOICE" as const : "PURCHASE_BILL" as const;
  const [party] = await db.select({ id: S.generalLedger.id, glType: S.generalLedger.glType, requiresSubLedger: S.generalLedger.requiresSubLedger })
    .from(S.generalLedger).where(and(eq(S.generalLedger.id, partyGLId), eq(S.generalLedger.companyId, companyId)));
  const expected = kind === "CREDIT" ? "CUSTOMER" : "VENDOR";
  if (!party || party.glType !== expected) throw new HttpError(404, "The note party was not found in this company.");
  if (party.requiresSubLedger && subLedgerId === undefined) return [];
  if (subLedgerId !== undefined && subLedgerId !== null) {
    const [sub] = await db.select({ id: S.subLedger.id, generalLedgerId: S.subLedger.generalLedgerId, isActive: S.subLedger.isActive })
      .from(S.subLedger).where(eq(S.subLedger.id, subLedgerId));
    if (!sub || sub.generalLedgerId !== partyGLId || !sub.isActive) throw new HttpError(400, "Choose an active sub-ledger belonging to this party.", "subLedgerId");
  }
  return openDocuments(db, { companyId, kind: partyKind, generalLedgerId: partyGLId, subLedgerId });
}
