import { Router, type Request } from "express";
import { and, eq } from "drizzle-orm";
import { db } from "../db";
import * as S from "../db/schema";
import * as SE from "../services/stockEntry";
import { salesInvoiceLookups } from "../services/salesInvoice";
import { usableSeries } from "../services/numberSeries";
import { HttpError, wrap } from "./_util";
import { whole, optWhole, q, companyOf, idOf, lockOverrideOf, acknowledgedOf, actorOf, pick, rows, type Kind } from "./_input";

// Stock entries: GET /lookups, GET /, GET /:id, POST /, PUT /:id, DELETE /:id, POST /:id/confirm, POST /:id/reverse
// GET /count-sheet (physical count: book stock of a location on a date)
// One family for Transfer, Adjustment and the rest; the type is part of the document and cannot be changed once saved.
export const stockEntryRouter = Router();
const MAX_LINES = 500;
const TYPES = SE.STOCK_ENTRY_TYPES;
const LINE = { productId: "int", altQty: "num", altUnitId: "int", qty: "num", unitId: "int", batchNo: "str", expiryDate: "date" } as const satisfies Record<string, Kind>;
const COST = { generalLedgerId: "int", purchaseBillId: "int", amount: "num", remarks: "str" } as const satisfies Record<string, Kind>;
const HEAD = {
  entryType: [...TYPES], entryNumber: "str", numberSeriesId: "int", entryDate: "date", fiscalYear: "str", locationId: "int", toLocationId: "int",
  direction: ["INCREASE", "DECREASE"], reason: [...SE.ADJUSTMENT_REASONS], issuedTo: "str", issueEntryId: "int", remarks: "str", bomId: "int", bomQty: "num",
} as const satisfies Record<string, Kind>;

const typeOf = (v: string | undefined): SE.StockEntryType | undefined => {
  if (v === undefined || v === "") return undefined;
  if (!(TYPES as readonly string[]).includes(v)) throw new HttpError(400, "entryType must be TRANSFER, ADJUSTMENT, ISSUE, CONSUMPTION, ISSUE_RETURN, FINISHED_GOODS or PHYSICAL.", "entryType");
  return v as SE.StockEntryType;
};
const input = (body: any, base: { companyId: number; branchId: number; id?: number }) =>
  ({ ...(pick(body, HEAD, "Stock entry") as any), lines: rows(body?.lines, LINE, "lines", MAX_LINES, "Line") as any, costs: rows(body?.costs, COST, "costs", 50, "Factory cost") as any, ...base }) as SE.StockEntryInput;
async function owned(id: number, companyId: number) {
  const [e] = await db.select({ id: S.stockEntry.id, branchId: S.stockEntry.branchId }).from(S.stockEntry).where(and(eq(S.stockEntry.id, id), eq(S.stockEntry.companyId, companyId)));
  if (!e) throw new HttpError(404, "Stock entry not found in this company.");
  return e;
}
const optsOf = (req: Request) => ({ lockOverride: lockOverrideOf(req), acknowledge: acknowledgedOf(req) });

// products (stock only is chosen on the screen), units, locations, fiscal years, and the number series of the type
stockEntryRouter.get("/lookups", wrap(async (req, res) => {
  const companyId = companyOf(req), branchId = whole(q(req, "branchId"), "branchId"), actor = await actorOf(req), type = typeOf(q(req, "entryType")) ?? "TRANSFER";
  const look = await salesInvoiceLookups(companyId, branchId, actor.userId);
  const series = await usableSeries(db as any, companyId, SE.entryDocType(type), actor.userId, branchId);
  res.json({ ...look, customers: [], subLedgers: [], agents: [], terms: [], series: series.map((s) => ({ id: s.id, name: s.name, mode: s.mode, isDefault: s.isDefault })) });
}));
stockEntryRouter.get("/open-issues", wrap(async (req, res) => {
  const companyId = companyOf(req), branchId = whole(q(req, "branchId"), "branchId");
  res.json(q(req, "for") === "receipt" ? await SE.listIssuesForReceipt(companyId, branchId, optWhole(q(req, "exceptId"), "exceptId") ?? null) : await SE.listOpenIssues(companyId, branchId));
}));
stockEntryRouter.get("/count-sheet", wrap(async (req, res) => {
  res.json(await SE.countSheet(companyOf(req), whole(q(req, "branchId"), "branchId"), optWhole(q(req, "locationId"), "locationId") ?? null, q(req, "date") ?? ""));
}));
stockEntryRouter.get("/cost-bills", wrap(async (req, res) => { res.json(await SE.listCostBills(companyOf(req), whole(q(req, "branchId"), "branchId"), optWhole(q(req, "exceptId"), "exceptId") ?? null)); }));
stockEntryRouter.get("/cost-ledgers", wrap(async (req, res) => { res.json(await SE.listCostLedgers(companyOf(req))); }));
stockEntryRouter.get("/", wrap(async (req, res) => {
  res.json(await SE.listStockEntries({
    companyId: companyOf(req), entryType: typeOf(q(req, "entryType")), branchId: optWhole(q(req, "branchId"), "branchId"), fiscalYear: q(req, "fiscalYear")?.slice(0, 15),
    status: q(req, "status"), search: q(req, "search")?.slice(0, 60), limit: optWhole(q(req, "limit"), "limit"),
  }));
}));
stockEntryRouter.get("/:id", wrap(async (req, res) => { res.json(await SE.getStockEntry(idOf(req), companyOf(req))); }));
stockEntryRouter.post("/", wrap(async (req, res) => {
  const companyId = whole(req.body?.companyId ?? q(req, "companyId"), "companyId"), branchId = whole(req.body?.branchId, "branchId");
  const result = await SE.saveStockEntry(input(req.body, { companyId, branchId }), await actorOf(req), optsOf(req));
  res.status(201).json({ result, document: await SE.getStockEntry(result.id, companyId) });
}));
stockEntryRouter.put("/:id", wrap(async (req, res) => {
  const id = idOf(req), companyId = companyOf(req), e = await owned(id, companyId);
  const result = await SE.saveStockEntry(input(req.body, { companyId, branchId: e.branchId, id }), await actorOf(req), optsOf(req));
  res.json({ result, document: await SE.getStockEntry(id, companyId) });
}));
stockEntryRouter.delete("/:id", wrap(async (req, res) => {
  const id = idOf(req); await owned(id, companyOf(req));
  res.json({ result: await SE.deleteStockEntry(id, await actorOf(req)) });
}));
stockEntryRouter.post("/:id/confirm", wrap(async (req, res) => {
  const id = idOf(req), companyId = companyOf(req); await owned(id, companyId);
  const result = await SE.confirmStockEntry(id, await actorOf(req), optsOf(req));
  res.json({ result, document: await SE.getStockEntry(id, companyId) });
}));
stockEntryRouter.post("/:id/reverse", wrap(async (req, res) => {
  const id = idOf(req), companyId = companyOf(req); await owned(id, companyId);
  const body = pick(req.body ?? {}, { date: "date", reason: "str" }, "Reversal");
  const result = await SE.reverseStockEntry(id, await actorOf(req), { date: body.date as any, reason: body.reason ?? "" }, optsOf(req));
  res.json({ result, document: await SE.getStockEntry(id, companyId) });
}));
