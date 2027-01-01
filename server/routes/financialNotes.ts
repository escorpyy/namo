import { reportBranches } from "./_branches";
import { Router, type Request } from "express";
import { eq } from "drizzle-orm";
import { db } from "../db";
import * as S from "../db/schema";
import * as F from "../services/financialNotes";
import type { Actor } from "../services/purchase/common";
import type { LockOverride } from "../services/periodLock";
import { HttpError, wrap } from "./_util";

export const financialNotesRouter = Router();
const q = (req: Request, k: string) => typeof req.query[k] === "string" ? req.query[k] as string : undefined;
function whole(v: unknown, name: string): number {
  const n = typeof v === "string" && /^\d{1,10}$/.test(v) ? Number(v) : v;
  if (typeof n !== "number" || !Number.isInteger(n) || n <= 0 || n > 2_000_000_000) throw new HttpError(400, `${name} is required.`, name);
  return n;
}
const optWhole = (v: unknown, name: string) => v === undefined || v === null || v === "" ? undefined : whole(v, name);
function text(v: unknown, name: string, max: number, required = false): string | undefined {
  if (v === undefined || v === null) {
    if (required) throw new HttpError(400, `${name} is required.`, name);
    return undefined;
  }
  if (typeof v !== "string" || v.length > max || (required && !v.trim())) throw new HttpError(400, `${name} must be text${required ? " and is required" : ""} (at most ${max} characters).`, name);
  return v;
}
function kindOf(v: unknown): F.FinancialNoteKind {
  if (v !== "CREDIT" && v !== "DEBIT") throw new HttpError(400, "kind must be CREDIT or DEBIT.", "kind");
  return v;
}
function amount(v: unknown, name: string): string | number {
  if ((typeof v !== "number" || !Number.isFinite(v)) && (typeof v !== "string" || !v.trim() || v.length > 40)) throw new HttpError(400, `${name} must be a number.`, name);
  return v as string | number;
}
function lockOverrideOf(req: Request): LockOverride | undefined {
  const o = req.body?.lockOverride;
  if (o === undefined || o === null) return undefined;
  if (typeof o !== "object" || Array.isArray(o)) throw new HttpError(400, "lockOverride must be an object.", "lockOverride");
  const { password, reason } = o as Record<string, unknown>;
  if (typeof password !== "string" || !password || typeof reason !== "string" || !reason.trim()) throw new HttpError(400, "lockOverride needs a password and reason.", "lockOverride");
  return { password, reason };
}
async function actorOf(req: Request): Promise<Actor> {
  const raw = req.body?.userId ?? q(req, "userId");
  if (raw === undefined || raw === null || raw === "") return { userId: null };
  const id = whole(raw, "userId");
  const [user] = await db.select({ id: S.user.id, isActive: S.user.isActive }).from(S.user).where(eq(S.user.id, id));
  if (!user || !user.isActive) throw new HttpError(400, "Unknown or inactive user.", "userId");
  return { userId: id };
}
function allocationsOf(v: unknown, name = "allocations") {
  if (v === undefined || v === null) return [] as { documentId: number; amount: string | number }[];
  if (!Array.isArray(v) || v.length > 100) throw new HttpError(400, `${name} must be a list of at most 100 rows.`, name);
  return v.map((a, i) => {
    if (!a || typeof a !== "object" || Array.isArray(a)) throw new HttpError(400, `Application ${i + 1} is invalid.`, name);
    const o = a as Record<string, unknown>;
    return { documentId: whole(o.documentId, `${name}.${i}.documentId`), amount: amount(o.amount, `${name}.${i}.amount`) };
  });
}
function inputOf(req: Request): F.FinancialNoteInput {
  const b = req.body ?? {};
  if (typeof b !== "object" || Array.isArray(b)) throw new HttpError(400, "The request body must be an object.");
  if (typeof b.noteDate !== "string") throw new HttpError(400, "noteDate is required.", "noteDate");
  if (!Array.isArray(b.lines) || b.lines.length < 1 || b.lines.length > 100) throw new HttpError(400, "Enter between 1 and 100 adjustment lines.", "lines");
  const lines = b.lines.map((x: unknown, i: number) => {
    if (!x || typeof x !== "object" || Array.isArray(x)) throw new HttpError(400, `Line ${i + 1} is invalid.`, "lines");
    const o = x as Record<string, unknown>;
    return { generalLedgerId: whole(o.generalLedgerId, `lines.${i}.generalLedgerId`), amount: amount(o.amount, `lines.${i}.amount`), narration: text(o.narration, `lines.${i}.narration`, 500) };
  });
  return {
    companyId: whole(b.companyId, "companyId"), branchId: whole(b.branchId, "branchId"), kind: kindOf(b.kind), noteDate: b.noteDate,
    fiscalYear: text(b.fiscalYear, "fiscalYear", 15), partyGLId: whole(b.partyGLId, "partyGLId"), subLedgerId: optWhole(b.subLedgerId, "subLedgerId") ?? null,
    partyReferenceNo: text(b.partyReferenceNo, "partyReferenceNo", 40), reason: text(b.reason, "reason", 200, true)!, lines, allocations: allocationsOf(b.allocations),
  };
}

financialNotesRouter.get("/lookups", wrap(async (req, res) => {
  const kind = kindOf(q(req, "kind"));
  res.json(await F.financialNoteLookups(whole(q(req, "companyId"), "companyId"), kind));
}));
financialNotesRouter.get("/", wrap(async (req, res) => {
  const rawKind = q(req, "kind");
  res.json({ rows: await F.listFinancialNotes({
    companyId: whole(q(req, "companyId"), "companyId"), branchId: optWhole(q(req, "branchId"), "branchId"),
    fiscalYear: q(req, "fiscalYear")?.slice(0, 15), kind: rawKind ? kindOf(rawKind) : undefined,
  }) });
}));
financialNotesRouter.get("/open-documents", wrap(async (req, res) => {
  const kind = kindOf(q(req, "kind"));
  const rows = await F.financialNoteOpenDocuments(
    whole(q(req, "companyId"), "companyId"), kind, whole(q(req, "partyGLId"), "partyGLId"), optWhole(q(req, "subLedgerId"), "subLedgerId"),
  );
  res.json({ rows });
}));
financialNotesRouter.get("/register", wrap(async (req, res) => {
  const dateParam = (name: string) => {
    const value = q(req, name);
    if (value !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new HttpError(400, `${name} must be a YYYY-MM-DD date.`, name);
    return value;
  };
  const rawOffset = q(req, "offset");
  const offset = rawOffset === undefined ? undefined : /^\d{1,10}$/.test(rawOffset) && Number(rawOffset) <= 1_000_000_000
    ? Number(rawOffset) : (() => { throw new HttpError(400, "offset must be a non-negative integer.", "offset"); })();
  res.json(await F.financialNoteRegister({
    companyId: whole(q(req, "companyId"), "companyId"), branchId: reportBranches(req), kind: kindOf(q(req, "kind")),
    from: dateParam("from"), to: dateParam("to"), partyGLId: optWhole(q(req, "partyGLId"), "partyGLId"),
    subLedgerId: optWhole(q(req, "subLedgerId"), "subLedgerId"), adjustmentGLId: optWhole(q(req, "adjustmentGLId"), "adjustmentGLId"),
    status: q(req, "status"), search: q(req, "search")?.slice(0, 60), limit: optWhole(q(req, "limit"), "limit"), offset,
  }));
}));
financialNotesRouter.get("/:id", wrap(async (req, res) => res.json(await F.getFinancialNote(whole(req.params.id, "id"), whole(q(req, "companyId"), "companyId")))));
financialNotesRouter.post("/", wrap(async (req, res) => {
  const result = await F.createFinancialNote(inputOf(req), await actorOf(req), { lockOverride: lockOverrideOf(req) });
  res.status(201).json({ result, document: await F.getFinancialNote(result.id, whole(req.body.companyId, "companyId")) });
}));
financialNotesRouter.post("/:id/apply", wrap(async (req, res) => {
  const id = whole(req.params.id, "id"), companyId = whole(q(req, "companyId"), "companyId");
  const body = req.body ?? {};
  const reason = text(body.reason, "reason", 200, true)!;
  const result = await F.applyFinancialNote(id, companyId, await actorOf(req), { reason, allocations: allocationsOf(body.allocations) }, { lockOverride: lockOverrideOf(req) });
  res.json({ result, document: await F.getFinancialNote(id, companyId) });
}));
financialNotesRouter.post("/:id/reverse", wrap(async (req, res) => {
  const id = whole(req.params.id, "id"), companyId = whole(q(req, "companyId"), "companyId"), body = req.body ?? {};
  const date = text(body.date, "date", 10);
  const reason = text(body.reason, "reason", 200, true)!;
  const result = await F.reverseFinancialNote(id, companyId, await actorOf(req), { date, reason }, { lockOverride: lockOverrideOf(req) });
  res.json({ result, document: await F.getFinancialNote(id, companyId) });
}));
