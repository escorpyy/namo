import { Router } from "express";
import { db } from "../db";
import { HttpError, wrap } from "./_util";
import { actorOf, companyOf, idOf, q, whole } from "./_input";
import { addOpeningBill, listOpeningBills, removeOpeningBill } from "../services/openingBill";
import type { SettlementKind } from "../services/billSettlement";

// Opening bills: /api/opening-bills   GET ?companyId&kind&generalLedgerId   POST body   DELETE /:id?companyId
const kindOf = (v: unknown): SettlementKind => {
  if (v !== "SALES_INVOICE" && v !== "PURCHASE_BILL") throw new HttpError(400, "kind must be SALES_INVOICE or PURCHASE_BILL.", "kind");
  return v;
};

export const openingBillRouter = Router();

openingBillRouter.get("/", wrap(async (req, res) => {
  res.json(await listOpeningBills(db, { companyId: companyOf(req), kind: kindOf(q(req, "kind")), generalLedgerId: whole(q(req, "generalLedgerId"), "generalLedgerId") }));
}));
openingBillRouter.post("/", wrap(async (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  res.json(await addOpeningBill({
    companyId: companyOf(req), branchId: whole(b.branchId, "branchId"), generalLedgerId: whole(b.generalLedgerId, "generalLedgerId"), kind: kindOf(b.kind),
    billNumber: b.billNumber, billDate: b.billDate, dueDate: b.dueDate, amount: b.amount,
  }, await actorOf(req)));
}));
openingBillRouter.delete("/:id", wrap(async (req, res) => {
  res.json(await removeOpeningBill({ companyId: companyOf(req), id: idOf(req) }, await actorOf(req)));
}));
