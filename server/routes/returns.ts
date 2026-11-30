import { Router, type Request } from "express";
import { db } from "../db";
import * as R from "../services/returnNotes";
import { createPurchaseReturn } from "../services/purchase/purchaseReturn";
import { HttpError, wrap } from "./_util";
import { whole, optWhole, q, companyOf, idOf, lockOverrideOf, acknowledgedOf, actorOf, pick, rows, type Kind } from "./_input";

export const returnsRouter = Router();
const HEAD = { salesInvoiceId: "int", partyGLId: "int", subLedgerId: "int", returnDate: "date", reason: "str", partyNoteNo: "str", referenceNo: "str", referenceDate: "date" } as const satisfies Record<string, Kind>;
const LINE = { salesInvoiceLineId: "int", productId: "int", qty: "num", rate: "num", locationId: "int", batchNo: "str", expiryDate: "date" } as const satisfies Record<string, Kind>;
const TERM = { termId: "int", calcType: ["PERCENT", "AMOUNT"], value: "num" } as const satisfies Record<string, Kind>;
const kindOf = (v: unknown): R.ReturnKind => {
  if (v !== "SALES" && v !== "PURCHASE") throw new HttpError(400, "kind must be SALES or PURCHASE.", "kind");
  return v;
};

returnsRouter.get("/", wrap(async (req, res) => {
  res.json(await R.listReturns({ companyId: companyOf(req), branchId: whole(q(req, "branchId"), "branchId"), fiscalYear: (q(req, "fiscalYear") ?? "").slice(0, 15), kind: kindOf(q(req, "kind")), search: q(req, "search")?.slice(0, 60) }));
}));
// the bills / invoices of a party that goods can still be returned from
returnsRouter.get("/documents", wrap(async (req, res) => {
  res.json(await R.returnableDocuments({ companyId: companyOf(req), branchId: whole(q(req, "branchId"), "branchId"), kind: kindOf(q(req, "kind")), partyGLId: whole(q(req, "partyGLId"), "partyGLId") }));
}));
returnsRouter.get("/invoices/:id", wrap(async (req, res) => { res.json(await R.returnableInvoice(idOf(req), companyOf(req))); }));
returnsRouter.get("/:id", wrap(async (req, res) => { res.json(await R.getReturnNote(idOf(req), companyOf(req))); }));

const noteInput = (req: Request): R.ReturnNoteInput => ({
  ...(pick(req.body, HEAD, "Return") as any),
  companyId: whole(req.body?.companyId ?? q(req, "companyId"), "companyId"), branchId: optWhole(req.body?.branchId, "branchId") ?? 0, kind: kindOf(req.body?.kind),
  lines: rows(req.body?.lines, LINE, "lines", 500, "Line") as any, terms: rows(req.body?.terms, TERM, "terms", 100, "Term") as any,
});

// What a return would come to, before it is posted: the real posting is run and then thrown away, so the figures and the refusals
// are exactly those of posting. A purchase return against a bill is previewed here too (billId + billLineId rows).
class Preview extends Error { constructor(public result: { basicAmount: string; termAmount: string; totalAmount: string }) { super("preview"); } }
returnsRouter.post("/preview", wrap(async (req, res) => {
  const actor = await actorOf(req), opts = { acknowledge: true, lockOverride: lockOverrideOf(req) };
  const billId = optWhole(req.body?.billId, "billId");
  try {
    await db.transaction(async (tx) => {
      if (billId) {
        const o = pick(req.body, { returnDate: "date", reason: "str", debitNoteNo: "str" }, "Return");
        const lines = rows(req.body?.lines, { billLineId: "int", qty: "num" }, "lines", 500, "Line") as any;
        throw new Preview(await createPurchaseReturn({ companyId: whole(req.body?.companyId, "companyId"), billId, returnDate: o.returnDate || undefined, reason: o.reason?.trim() || undefined, debitNoteNo: o.debitNoteNo || null, lines }, actor, { ...opts, tx }));
      }
      throw new Preview(await R.createReturnNote(noteInput(req), actor, { ...opts, tx }));
    });
  } catch (e) {
    if (!(e instanceof Preview)) throw e;
    const { basicAmount, termAmount, totalAmount } = e.result;
    res.json({ basicAmount, termAmount, totalAmount });
  }
}));

returnsRouter.post("/", wrap(async (req, res) => {
  const input = noteInput(req), companyId = input.companyId;
  const result = await R.createReturnNote(input, await actorOf(req), { lockOverride: lockOverrideOf(req), acknowledge: acknowledgedOf(req) });
  res.status(201).json({ result, document: await R.getReturnNote(result.id, companyId) });
}));
returnsRouter.post("/:id/reverse", wrap(async (req, res) => {
  const id = idOf(req), companyId = companyOf(req);
  const body = pick(req.body ?? {}, { date: "date", reason: "str" }, "Reversal");
  const result = await R.reverseReturnNote(id, companyId, await actorOf(req), { date: body.date || null, reason: body.reason, lockOverride: lockOverrideOf(req) });
  res.json({ result, document: await R.getReturnNote(id, companyId) });
}));
