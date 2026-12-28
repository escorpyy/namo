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
  const branchId = num(req.query.branchId ?? body.branchId);
  if (!named.length && branchId !== null) {
    // Numbering checks name only a branch, which belongs to exactly one company.
    const [b] = await db.select({ companyId: S.branch.companyId }).from(S.branch).where(eq(S.branch.id, branchId));
    if (b) named.push({ raw: b.companyId, source: false });
  }
  if (!named.length) return deny("The request names no company.");
  const adminOnly = path.startsWith("/masters/user-access") || (write && path.startsWith("/period-lock"));
  for (const x of named) {
    const id = num(x.raw);
    // The source of a copy is only read, and a branch number belongs to one company only.
    const need = adminOnly ? RANK.ADMIN : write && !x.source ? RANK.ACCOUNTANT : RANK.VIEWER;
    if (id === null || roleIn(id, x.source ? null : branchId) < need) return deny();
  }
  next();
}
