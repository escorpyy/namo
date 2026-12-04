import { Router } from "express";
import { actorOf, companyOf, optWhole, q, whole } from "./_input";
import { HttpError, wrap } from "./_util";
import { parseDate } from "../services/purchase/common";
import { getBankReconciliation, saveBankReconciliation, type ReconciliationItem, type ReconciliationSource } from "../services/bankReconciliation";

export const bankReconciliationRouter = Router();

function yearCode(value: unknown): string {
  if (typeof value !== "string" || value.trim() === "" || value.length > 15) throw new HttpError(400, "fiscalYear is required (15 characters at most).", "fiscalYear");
  return value.trim();
}
function statementDate(value: unknown): string {
  if (typeof value !== "string") throw new HttpError(400, "statementDate is required.", "statementDate");
  return parseDate(value, "statementDate").toISOString().slice(0, 10);
}
function itemsOf(value: unknown): ReconciliationItem[] {
  if (!Array.isArray(value)) throw new HttpError(400, "items must be a list.", "items");
  if (value.length > 5000) throw new HttpError(400, "At most 5000 reconciliation selections are allowed.", "items");
  const seen = new Set<string>();
  return value.map((raw, index) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new HttpError(400, `items ${index + 1} must be an object.`, "items");
    const sourceType = (raw as any).sourceType;
    if (sourceType !== "JOURNAL" && sourceType !== "CASH_BANK") throw new HttpError(400, `items ${index + 1}: sourceType must be JOURNAL or CASH_BANK.`, "items");
    const sourceLineId = whole((raw as any).sourceLineId, `items[${index}].sourceLineId`);
    const key = `${sourceType}:${sourceLineId}`;
    if (seen.has(key)) throw new HttpError(400, "A source line may appear only once in items.", "items");
    seen.add(key);
    return { sourceType: sourceType as ReconciliationSource, sourceLineId };
  });
}

bankReconciliationRouter.get("/", wrap(async (req, res) => {
  const fiscalYear = yearCode(q(req, "fiscalYear"));
  const input = {
    companyId: companyOf(req),
    branchId: whole(q(req, "branchId"), "branchId"),
    fiscalYear,
    generalLedgerId: optWhole(q(req, "generalLedgerId"), "generalLedgerId"),
    statementDate: statementDate(q(req, "statementDate")),
  };
  res.json(await getBankReconciliation(input));
}));

bankReconciliationRouter.post("/", wrap(async (req, res) => {
  const body = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Request body must be an object.");
  const actor = await actorOf(req);
  const input = {
    companyId: whole(body.companyId, "companyId"),
    branchId: whole(body.branchId, "branchId"),
    fiscalYear: yearCode(body.fiscalYear),
    generalLedgerId: whole(body.generalLedgerId, "generalLedgerId"),
    statementDate: statementDate(body.statementDate),
    statementEndingBalance: body.statementEndingBalance,
    userId: actor.userId,
    items: itemsOf(body.items),
  };
  res.json(await saveBankReconciliation(input));
}));
