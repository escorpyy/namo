// Who may do what. One gate for every /api route, after the session check. Refuses by default:
// a request that names no company is turned away unless it is listed here.
import { and, eq } from "drizzle-orm";
import type { NextFunction, Request, Response } from "express";
import { db } from "./db";
import * as S from "./db/schema";

export type Grant = { companyId: number; branchId: number | null; role: "ADMIN" | "ACCOUNTANT" | "VIEWER" };
const RANK = { VIEWER: 0, ACCOUNTANT: 1, ADMIN: 2 };

export const grantsOf = (userId: number): Promise<Grant[]> =>
  db.select({ companyId: S.userCompanyAccess.companyId, branchId: S.userCompanyAccess.branchId, role: S.userCompanyAccess.role })
    .from(S.userCompanyAccess).where(and(eq(S.userCompanyAccess.userId, userId), eq(S.userCompanyAccess.isActive, true)));

const num = (v: unknown) => (typeof v === "number" || (typeof v === "string" && /^\d{1,10}$/.test(v)) ? Number(v) : null);

export async function requireAccess(req: Request, res: Response, next: NextFunction) {
  if (res.locals.isOwner) return next();
  const deny = (message = "You do not have permission to do this.") => void res.status(403).json({ message });
  const path = req.path.replace(/\/+$/, "").toLowerCase();
  const write = req.method !== "GET" && req.method !== "HEAD";
  if (path === "/context") return next();
  // Creating, restoring and erasing companies, and user accounts, belong to the owner.
  if (path === "/companies" || path.startsWith("/companies/") || path === "/masters/users" || path.startsWith("/masters/users/")) return deny();

  const grants = await grantsOf(res.locals.userId);
  const roleIn = (companyId: number, branchId: number | null) => {
    const rows = grants.filter((g) => g.companyId === companyId && (branchId === null || g.branchId === null || g.branchId === branchId));
    return rows.length ? Math.max(...rows.map((g) => RANK[g.role])) : -1;
  };

  // Fixed lists a screen needs before any company matters.
  if (!write && (path === "/number-series/users" || path === "/copy-masters/kinds")) return grants.length ? next() : deny();

  if (path === "/masters/companies" || path.startsWith("/masters/companies/")) {
    const id = num(path.split("/")[3]);
    if (id !== null) return roleIn(id, null) >= (write ? RANK.ADMIN : RANK.VIEWER) ? next() : deny();
    if (write) return deny();
    // Lists and searches: only the user's own companies go out.
    const send = res.json.bind(res);
    res.json = (body: unknown) => send(Array.isArray(body) ? body.filter((c: { id: number }) => roleIn(c.id, null) >= 0) : body);
    return next();
  }

  // Edit and delete of a master check the record against ?companyId, so it must be there.
  if (write && path.startsWith("/masters/") && num(req.query.companyId) === null) return deny("The request names no company.");

  const body = (req.body ?? {}) as Record<string, unknown>;
  const named = [req.query.companyId, body.companyId, req.query.targetCompanyId, body.targetCompanyId, req.query.sourceCompanyId, body.sourceCompanyId]
    .map((v, i) => ({ raw: v, source: i >= 4 })).filter((x) => x.raw !== undefined && x.raw !== null && x.raw !== "");
  // Every branch the request names is checked: the query and the body may differ. null = none named.
  const branches = [req.query.branchId, body.branchId].filter((v) => v !== undefined && v !== null && v !== "").map(num);
  if (!branches.length) branches.push(null);
  else if (branches.includes(null)) return deny();
  if (!named.length && branches[0] !== null) {
    // Numbering checks name only a branch, which belongs to exactly one company.
    const [b] = await db.select({ companyId: S.branch.companyId }).from(S.branch).where(eq(S.branch.id, branches[0]));
    if (b) named.push({ raw: b.companyId, source: false });
  }
  if (!named.length) return deny("The request names no company.");
  const adminOnly = path.startsWith("/masters/user-access") || (write && path.startsWith("/period-lock"));
  for (const x of named) {
    const id = num(x.raw);
    // The source of a copy is only read, and a branch number belongs to one company only.
    const need = adminOnly ? RANK.ADMIN : write && !x.source ? RANK.ACCOUNTANT : RANK.VIEWER;
    if (id === null || (x.source ? [null] : branches).some((b) => roleIn(id, b) < need)) return deny();
  }
  // A record asked for by id may sit in another branch than any the request names.
  const record = await branchOfRecord(path);
  if (record && grants.some((g) => g.companyId === record.companyId) && roleIn(record.companyId, record.branchId) < (write ? RANK.ACCOUNTANT : RANK.VIEWER))
    return deny();
  // A one-branch user sees shared setup data, their own branch's records, and requests narrowed to that branch.
  const limited = !record && named.some((x) => !x.source && !grants.some((g) => g.companyId === num(x.raw) && g.branchId === null));
  if (limited && (IGNORES_BRANCH.test(path) || (branches[0] === null && !SHARED.test(path) && !SELF_FILTERED.test(path))))
    return deny("Your access is limited to one branch, and this covers the whole company.");
  // The branches a limited user may see, for the routes that filter by them.
  if (limited) res.locals.branchLimit = grants.filter((g) => named.some((x) => num(x.raw) === g.companyId) && g.branchId !== null).map((g) => g.branchId);
  next();
}

// Company-wide data whatever branch is named, because the route does not filter by it.
const IGNORES_BRANCH = /^\/(audit|year-end-close|ledger-reassign|fixed-assets\/tax|purchase\/product-history|cash-bank-vouchers\/advances\/applications)(\/|$)/;
// Needs no branch: masters and setup, pickers, and the open bills and advances of one account that voucher entry reads.
const SHARED = /^\/(masters|code-rules|number-series|gl-setup|cash-flow-classes|entry-control|product-gl-defaults|period-lock|copy-masters)(\/|$)|^\/boms(?!\/variance)(\/|$)|^\/statement-templates(\/\d+)?(\/(copy|definition|default))?$|\/lookups$|^\/financial-notes\/open-documents$/;
// These narrow their own rows to res.locals.branchLimit, so they may be asked without a branch.
const SELF_FILTERED = /^\/(boms\/variance|cheques|fixed-assets)$|^\/stock\/(ledger|valuation|aging)$|^\/(sales\/invoices|purchase\/bills\/register|journal-vouchers\/register|cash-bank-vouchers\/register|financial-notes\/register|returns\/register|vat-registers|register-lines)$|^\/financial-reports\/|^\/(day-book|ledger-report)$|^\/statement-templates\/\d+\/(report|unmapped)$|^\/cash-bank-vouchers\/(ageing|outstanding|open-documents|advances)$/;

// Path (lower case) -> the table whose id it carries. A new route that takes a branch document's id belongs here.
const RECORDS = [
  [/^\/journal-vouchers\/(\d+)(\/|$)/, S.journalVoucher],
  [/^\/cash-bank-vouchers\/(\d+)(\/|$)/, S.cashBankVoucher],
  [/^\/purchase\/orders\/(\d+)(\/|$)/, S.purchaseOrder],
  [/^\/purchase\/(?:challans|bills\/from-challan)\/(\d+)(\/|$)/, S.purchaseChallan],
  [/^\/purchase\/bills\/(\d+)(\/|$)/, S.purchaseBill],
  [/^\/purchase\/import-assessments\/(\d+)(\/|$)/, S.purchaseImportAssessment],
  [/^\/(?:sales|returns)\/invoices\/(\d+)(\/|$)/, S.salesInvoice],
  [/^\/sales\/(?:challans|invoices\/from-challan)\/(\d+)(\/|$)/, S.salesChallan],
  [/^\/returns\/(\d+)(\/|$)/, S.returnNote],
  [/^\/financial-notes\/(\d+)(\/|$)/, S.financialNote],
  [/^\/stock-entries\/(\d+)(\/|$)/, S.stockEntry],
  [/^\/cheques\/(\d+)(\/|$)/, S.cheque],
  [/^\/fixed-assets\/runs\/(\d+)(\/|$)/, S.depreciationRun],
  [/^\/fixed-assets\/(\d+)(\/|$)/, S.fixedAsset],
  [/^\/opening-bills\/(\d+)(\/|$)/, S.openingBill],
] as const;

async function branchOfRecord(path: string) {
  // An advance adjustment belongs to the branch of the voucher holding the advance.
  const undo = Number(/^\/cash-bank-vouchers\/advances\/applications\/(\d+)\/undo$/.exec(path)?.[1]);
  if (undo && undo <= 2_147_483_647) {
    const v = S.cashBankVoucher;
    const [row] = await db.select({ companyId: v.companyId, branchId: v.branchId }).from(S.advanceApplication)
      .innerJoin(v, eq(v.id, S.advanceApplication.cashBankVoucherId)).where(eq(S.advanceApplication.id, undo));
    return row;
  }
  for (const [pattern, table] of RECORDS) {
    const id = Number(pattern.exec(path)?.[1]);
    if (!id || id > 2_147_483_647) continue;
    const [row] = await db.select({ companyId: table.companyId, branchId: table.branchId }).from(table).where(eq(table.id, id));
    return row;
  }
}
