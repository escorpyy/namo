import { reportBranches } from "./_branches";
import { Router } from "express";
import { vatRegisters } from "../services/vatRegister";
import { parseDate } from "../services/purchase/common";
import { HttpError, wrap } from "./_util";
import { companyOf, optWhole, q } from "./_input";

// GET /api/vat-registers?companyId&from=YYYY-MM-DD&to=YYYY-MM-DD[&branchId]   (all branches when none: VAT is filed per PAN)
export const vatRegisterRouter = Router();
vatRegisterRouter.get("/", wrap(async (req, res) => {
  const day = (name: string) => {
    const v = q(req, name);
    if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new HttpError(400, `${name} must be a date like 2026-12-02.`, name);
    return parseDate(v, name).toISOString().slice(0, 10);
  };
  const from = day("from"), to = day("to");
  if (from > to) throw new HttpError(400, "Start date must be on or before end date.", "from");
  res.json(await vatRegisters({ companyId: companyOf(req), branchId: reportBranches(req), from, to }));
}));
