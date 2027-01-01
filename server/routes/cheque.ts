import { reportBranches } from "./_branches";
import { Router, type Request } from "express";
import { actorOf, companyOf, idOf, optWhole, pick, q, whole } from "./_input";
import { HttpError, wrap } from "./_util";
import { chequeHistory, followUpCheque, listCheques, saveCheque, setChequeStatus, setStatusDate, suggestVoucherNumber } from "../services/cheque";

export const chequeRouter = Router();

const directionOf = (v: unknown): "RECEIVED" | "ISSUED" => {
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
  res.json(await listCheques(companyOf(req), reportBranches(req), directionOf(q(req, "direction"))));
}));
chequeRouter.get("/voucher-number", wrap(async (req, res) => {
  const chequeId = optWhole(q(req, "chequeId"), "chequeId") ?? null;
  res.json({ number: await suggestVoucherNumber(companyOf(req), whole(q(req, "branchId"), "branchId"), text(q(req, "date"), "date", 10, true), chequeId) });
}));
chequeRouter.get("/:id/history", wrap(async (req, res) => {
  res.json(await chequeHistory(companyOf(req), idOf(req)));
}));
async function chequeBody(req: Request) {
  const b = pick(req.body, { drawerBank: "str", chequeNumber: "str", chequeDate: "date", amount: "str", entryDate: "date", remarks: "str", refNo: "str", issuerName: "str", issuerType: "str", instrument: "str", fee: "str" }, "Cheque");
  const amount = String(b.amount ?? "");
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0) throw new HttpError(400, "Enter an amount above zero (two decimals at most).", "amount");
  const fee = String(b.fee ?? "") || "0";
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(fee)) throw new HttpError(400, "Enter a fee of zero or more.", "fee");
  if (!["", "I", "F"].includes(b.issuerType ?? "")) throw new HttpError(400, "I/F must be I or F.", "issuerType");
  if (!["CHEQUE", "IPS"].includes(b.instrument || "CHEQUE")) throw new HttpError(400, "Type must be Cheque or IPS.", "instrument");
  return {
    refNo: text(b.refNo, "refNo", 30), issuerName: text(b.issuerName, "issuerName", 100), issuerType: b.issuerType ?? "",
    instrument: b.instrument || "CHEQUE", fee, agentId: optWhole(req.body.agentId, "agentId") ?? null,
    companyId: whole(req.body.companyId, "companyId"), branchId: whole(req.body.branchId, "branchId"), direction: directionOf(req.body.direction),
    partyId: whole(req.body.partyId, "partyId"), bankLedgerId: optWhole(req.body.bankLedgerId, "bankLedgerId") ?? null,
    drawerBank: text(b.drawerBank, "drawerBank", 50), chequeNumber: text(b.chequeNumber, "chequeNumber", 30, true),
    voucherNumber: text(req.body.voucherNumber, "voucherNumber", 30),
    chequeDate: text(b.chequeDate, "chequeDate", 10, true), entryDate: text(b.entryDate, "entryDate", 10, true),
    amount, remarks: text(b.remarks, "remarks", 200), userId: (await actorOf(req)).userId,
  };
}
chequeRouter.post("/", wrap(async (req, res) => {
  res.status(201).json(await saveCheque(await chequeBody(req)));
}));
chequeRouter.put("/:id", wrap(async (req, res) => {
  res.json(await saveCheque(await chequeBody(req), idOf(req)));
}));
chequeRouter.post("/:id/status", wrap(async (req, res) => {
  const status = text(req.body?.status, "status", 10, true) as Parameters<typeof setChequeStatus>[0]["status"];
  res.json(await setChequeStatus({
    companyId: whole(req.body.companyId, "companyId"), id: idOf(req), status,
    date: text(req.body.date, "date", 10, true), note: text(req.body.note, "note", 200), bankLedgerId: optWhole(req.body.bankLedgerId, "bankLedgerId") ?? null, bankSubLedgerId: optWhole(req.body.bankSubLedgerId, "bankSubLedgerId") ?? null, userId: (await actorOf(req)).userId,
    voucherNumber: text(req.body.voucherNumber, "voucherNumber", 30), amount: text(req.body.amount, "amount", 15), instrumentType: text(req.body.instrumentType, "instrumentType", 20),
  }));
}));
chequeRouter.post("/:id/status-date", wrap(async (req, res) => {
  res.json(await setStatusDate({ companyId: whole(req.body?.companyId, "companyId"), id: idOf(req), date: text(req.body.date, "date", 10, true), userId: (await actorOf(req)).userId }));
}));
chequeRouter.post("/:id/follow-up", wrap(async (req, res) => {
  res.json(await followUpCheque({
    companyId: whole(req.body?.companyId, "companyId"), id: idOf(req), response: text(req.body.response, "response", 100, true),
    nextDate: text(req.body.nextDate, "nextDate", 10), userId: (await actorOf(req)).userId,
  }));
}));
