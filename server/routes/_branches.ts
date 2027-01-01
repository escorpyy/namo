import type { Request, Response } from "express";
import { sql } from "drizzle-orm";
import { db } from "../db";
import { q, whole } from "./_input";

/** The branches a report covers: one by id, or "all" (for a limited user, all of theirs). Never empty, so `IN (…)` stays valid. */
export async function branchScope(req: Request, res: Response, companyId: number): Promise<number[]> {
  if (q(req, "branchId") !== "all") return [whole(q(req, "branchId"), "branchId")];
  const rows = (await db.execute(sql`SELECT id FROM "Branch" WHERE "companyId" = ${companyId} ORDER BY id`)) as unknown as { id: number }[];
  const limit: number[] | undefined = res.locals.branchLimit;
  const ids = rows.map((b) => Number(b.id)).filter((id) => !limit || limit.includes(id));
  return ids.length ? ids : [0];
}

/** For lists that can span branches: the one asked for, else every branch the user may see (undefined = no limit). */
export function reportBranches(req: Request): number | number[] | undefined {
  const raw = q(req, "branchId");
  return raw && raw !== "all" ? whole(raw, "branchId") : req.res?.locals.branchLimit;
}
