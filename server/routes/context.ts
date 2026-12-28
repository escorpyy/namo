import { Router } from "express";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { db } from "../db";
import { branch, company, fiscalYear, user } from "../db/schema";
import { HttpError, wrap } from "./_util";
import { grantsOf } from "../access";

export const contextRouter = Router();

// Header switcher ka data: Company -> Branch -> Fiscal Year
contextRouter.get(
  "/",
  wrap(async (_req, res) => {
    const [companies, branches, years, users] = await Promise.all([
      db.select().from(company).where(and(eq(company.isActive, true), isNull(company.deletedAt))).orderBy(asc(company.name)),
      db.select().from(branch).where(eq(branch.isActive, true)).orderBy(asc(branch.name)),
      db.select().from(fiscalYear).orderBy(desc(fiscalYear.startDate)),
      db.select().from(user).where(eq(user.id, res.locals.userId)),
    ]);

    const grants = res.locals.isOwner ? null : await grantsOf(res.locals.userId);
    const mayCompany = (id: number) => !grants || grants.some((g) => g.companyId === id);
    const mayBranch = (c: number, b: number) => !grants || grants.some((g) => g.companyId === c && (g.branchId === null || g.branchId === b));
    const visible = companies.filter((c) => mayCompany(c.id));
    if (grants && !visible.length) throw new HttpError(403, "You have no access to any company yet. Ask the owner to give you access.");

    res.json({
      user: { id: users[0].id, name: users[0].name, isOwner: users[0].isOwner },
      companies: visible.map((c) => ({
        id: c.id,
        code: c.code,
        name: c.name,
        branches: branches
          .filter((b) => b.companyId === c.id && mayBranch(c.id, b.id))
          .map((b) => ({ id: b.id, name: b.name, isHeadOffice: b.isHeadOffice })),
        fiscalYears: years
          .filter((y) => y.companyId === c.id)
          .map((y) => ({ id: y.id, code: y.code, isCurrent: y.isCurrent, startDate: y.startDate.toISOString().slice(0, 10), endDate: y.endDate.toISOString().slice(0, 10) })),
      })),
    });
  }),
);
