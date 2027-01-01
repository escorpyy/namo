import { Router } from "express";
import { DAY_BOOK_STATUSES, VOUCHER_TYPES, type DayBookStatus, type VoucherType } from "../../shared/dayBook";
import { dayBook } from "../services/dayBook";
import { parseDate } from "../services/purchase/common";
import { branchScope } from "./_branches";
import { companyOf, q } from "./_input";
import { HttpError, wrap } from "./_util";

export const dayBookRouter = Router();

dayBookRouter.get("/", wrap(async (req, res) => {
  const companyId = companyOf(req);
  const branchIds = await branchScope(req, res, companyId);
  const fiscalYear = q(req, "fiscalYear")?.slice(0, 15);
  if (!fiscalYear) throw new HttpError(400, "fiscalYear is required.", "fiscalYear");
  const from = q(req, "from"), to = q(req, "to");
  if (!from || !to) throw new HttpError(400, "A start and end date are required.", "from");
  const start = parseDate(from, "from").toISOString().slice(0, 10), end = parseDate(to, "to").toISOString().slice(0, 10);
  if (start > end) throw new HttpError(400, "Start date must be on or before end date.", "from");
  const type = q(req, "type") || "ALL";
  if (type !== "ALL" && !(VOUCHER_TYPES as readonly string[]).includes(type)) throw new HttpError(400, "Unknown voucher type.", "type");
  const status = q(req, "status") || "POSTED";
  if (!(DAY_BOOK_STATUSES as readonly string[]).includes(status)) throw new HttpError(400, "Status must be POSTED, DRAFT or ALL.", "status");
  res.json(await dayBook({
    companyId, branchIds, fiscalYear, from: start, to: end,
    type: type === "ALL" ? undefined : (type as VoucherType), status: status as DayBookStatus, search: q(req, "search")?.trim().slice(0, 60),
    page: Math.max(1, Math.min(100000, Math.trunc(Number(q(req, "page")) || 1))),
    pageSize: Math.max(20, Math.min(200, Math.trunc(Number(q(req, "pageSize")) || 100))),
  }));
}));
