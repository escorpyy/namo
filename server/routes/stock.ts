import { Router, type Request, type Response } from "express";
import { db } from "../db";
import { stockBalance } from "../services/stockLedger";
import { stockLedgerReport } from "../services/stockLedgerReport";
import { stockValuation } from "../services/stockValuation";
import { stockAging } from "../services/stockAging";
import { parseEdges } from "../services/stockAgingMath";
import { HttpError, wrap } from "./_util";
import { branchScope } from "./_branches";
import { combineAging, combineLedger, combineValuation } from "../services/stockCombined";

// GET /api/stock/balance?companyId[&branchId][&productId][&locationId][&asOf=YYYY-MM-DD]
// Stock on hand by product, location and batch, from the stock ledger.
export const stockRouter = Router();

// "all" (chosen in the header) works out each branch the user may see, then combines them.
async function perBranch<T>(req: Request, res: Response, companyId: number, one: (branchId: number) => Promise<T>, combine: (parts: T[]) => T): Promise<T> {
  const ids = req.query.branchId === "all" ? await branchScope(req, res, companyId) : [whole(req.query.branchId, "branchId")!];
  const parts: T[] = [];
  for (const id of ids) parts.push(await one(id));
  return parts.length === 1 ? parts[0] : combine(parts);
}

const whole = (v: unknown, name: string, required = true): number | undefined => {
  if (v === undefined || v === "") { if (required) throw new HttpError(400, `${name} is required.`, name); return undefined; }
  const n = typeof v === "string" && /^\d{1,9}$/.test(v) ? Number(v) : NaN;
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, `${name} must be a whole number.`, name);
  return n;
};

stockRouter.get("/balance", wrap(async (req, res) => {
  const asOfText = typeof req.query.asOf === "string" ? req.query.asOf : "";
  if (asOfText && !/^\d{4}-\d{2}-\d{2}$/.test(asOfText)) throw new HttpError(400, "asOf must be a date like 2026-11-23.", "asOf");
  res.json(await stockBalance(db, {
    companyId: whole(req.query.companyId, "companyId")!, branchId: whole(req.query.branchId, "branchId", false),
    productId: whole(req.query.productId, "productId", false), locationId: whole(req.query.locationId, "locationId", false),
    asOf: asOfText ? new Date(`${asOfText}T00:00:00Z`) : undefined,
  }));
}));

// GET /api/stock/valuation?companyId[&branchId][&asOf=YYYY-MM-DD][&productId]
// Closing stock value: balance qty x costing rate per product, by each product's valuation method (FIFO / weighted average / standard cost).
// GET /api/stock/ledger?companyId&branchId&from=YYYY-MM-DD&to=YYYY-MM-DD[&valued=1]
// Stock Ledger Report: every stock movement of the branch in the period, by product, with a running balance; with valued=1 also the value
// (same rules as the valuation above, so a product's closing value here is its Stock Valuation figure for the To date).
stockRouter.get("/ledger", wrap(async (req, res) => {
  const day = (v: unknown, name: string) => {
    if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new HttpError(400, `${name} is required, as a date like 2026-11-23.`, name);
    return v;
  };
  const companyId = whole(req.query.companyId, "companyId")!;
  const from = day(req.query.from, "from"), to = day(req.query.to, "to"), valued = req.query.valued === "1" || req.query.valued === "true";
  res.json(await perBranch(req, res, companyId, (branchId) => stockLedgerReport(db, { companyId, branchId, from, to, valued }), combineLedger));
}));

stockRouter.get("/valuation", wrap(async (req, res) => {
  const asOf = typeof req.query.asOf === "string" ? req.query.asOf : "";
  if (asOf && !/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new HttpError(400, "asOf must be a date like 2026-11-23.", "asOf");
  const companyId = whole(req.query.companyId, "companyId")!, productId = whole(req.query.productId, "productId", false);
  const one = (branchId?: number) => stockValuation(db, { companyId, branchId, productId, asOf: asOf || undefined });
  // With no branch named the company's stock is costed as one pool, as before.
  res.json(req.query.branchId ? await perBranch(req, res, companyId, one, combineValuation) : await one(undefined));
}));

// GET /api/stock/aging?companyId&branchId&asOf=YYYY-MM-DD[&buckets=30,60,90,180]
// Stock Aging: the stock on hand on a date, by product, in age slabs (days since receipt, oldest issued first). Quantity and value add up to Stock Valuation.
stockRouter.get("/aging", wrap(async (req, res) => {
  const asOf = req.query.asOf;
  if (typeof asOf !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new HttpError(400, "asOf is required, as a date like 2026-11-23.", "asOf");
  let edges: number[];
  try { edges = parseEdges(typeof req.query.buckets === "string" ? req.query.buckets : undefined); } catch (e) { throw new HttpError(400, (e as Error).message, "buckets"); }
  const companyId = whole(req.query.companyId, "companyId")!, date = asOf;
  res.json(await perBranch(req, res, companyId, (branchId) => stockAging(db, { companyId, branchId, asOf: date, edges }), combineAging));
}));
