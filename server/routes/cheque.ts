import { Router } from "express";
import { actorOf, companyOf, idOf, optWhole, pick, q, whole } from "./_input";
import { HttpError, wrap } from "./_util";
import { chequeHistory, createCheque, listCheques, setChequeStatus } from "../services/cheque";

export const chequeRouter = Router();

const directionOf = (v: unknown) => {
  if (v !== "RECEIVED" && v !== "ISSUED") throw new HttpError(400, "direction must be RECEIVED or ISSUED.", "direction");
  return v;
};
const text = (v: unknown, name: string, max: number, required = false) => {
  const s = typeof v === "string" ? v.trim() : "";
  if (required && !s) throw new HttpError(400, `${name} is required.`, name);
  if (s.length > max) throw new HttpError(400, `${name}: ${max} characters at most.`, name);
  return s;
};

chequeRouter.get("/", wrap(async (req, res) => {
  res.json(await listCheques(companyOf(req), whole(q(req, "branchId"), "branchId"), directionOf(q(req, "direction"))));
}));
chequeRouter.get("/:id/history", wrap(async (req, res) => {
  res.json(await chequeHistory(companyOf(req), idOf(req)));
}));
chequeRouter.post("/", wrap(async (req, res) => {
  const b = pick(req.body, { drawerBank: "str", chequeNumber: "str", chequeDate: "date", amount: "str", entryDate: "date", remarks: "str" }, "Cheque");
  const amount = String(b.amount ?? "");
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0) throw new HttpError(400, "Enter an amount above zero (two decimals at most).", "amount");
  res.status(201).json(await createCheque({
    companyId: whole(req.body.companyId, "companyId"), branchId: whole(req.body.branchId, "branchId"), direction: directionOf(req.body.direction),
    partyId: whole(req.body.partyId, "partyId"), bankLedgerId: optWhole(req.body.bankLedgerId, "bankLedgerId") ?? null,
    drawerBank: text(b.drawerBank, "drawerBank", 50), chequeNumber: text(b.chequeNumber, "chequeNumber", 30, true),
    chequeDate: text(b.chequeDate, "chequeDate", 10, true), entryDate: text(b.entryDate, "entryDate", 10, true),
    amount, remarks: text(b.remarks, "remarks", 200), userId: (await actorOf(req)).userId,
  }));
}));
chequeRouter.post("/:id/status", wrap(async (req, res) => {
  const status = text(req.body?.status, "status", 10, true) as Parameters<typeof setChequeStatus>[0]["status"];
  res.json(await setChequeStatus({
    companyId: whole(req.body.companyId, "companyId"), id: idOf(req), status,
    date: text(req.body.date, "date", 10, true), note: text(req.body.note, "note", 200), userId: (await actorOf(req)).userId,
  }));
}));
