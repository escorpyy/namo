import { asc, eq, inArray } from "drizzle-orm";
import { Router } from "express";
import { classesFor, type CashFlowClass } from "../../shared/cash-flow-class";
import { db } from "../db";
import * as S from "../db/schema";
import { companyOf, whole } from "./_input";
import { HttpError, wrap } from "./_util";

export const cashFlowClassesRouter = Router();

async function accounts(companyId: number) {
  const groups = await db.select({ id: S.accountGroup.id, code: S.accountGroup.code, name: S.accountGroup.description, type: S.accountGroup.type, cashFlowClass: S.accountGroup.cashFlowClass })
    .from(S.accountGroup).where(eq(S.accountGroup.companyId, companyId)).orderBy(asc(S.accountGroup.code));
  const subGroups = groups.length ? await db.select({ id: S.accountSubGroup.id, code: S.accountSubGroup.code, name: S.accountSubGroup.description, accountGroupId: S.accountSubGroup.accountGroupId, cashFlowClass: S.accountSubGroup.cashFlowClass })
    .from(S.accountSubGroup).where(inArray(S.accountSubGroup.accountGroupId, groups.map((g) => g.id))).orderBy(asc(S.accountSubGroup.code)) : [];
  const ledgers = await db.select({ id: S.generalLedger.id, code: S.generalLedger.code, name: S.generalLedger.name, accountGroupId: S.generalLedger.accountGroupId, accountSubGroupId: S.generalLedger.accountSubGroupId, isCashOrBank: S.generalLedger.isCashOrBank, cashFlowClass: S.generalLedger.cashFlowClass })
    .from(S.generalLedger).where(eq(S.generalLedger.companyId, companyId)).orderBy(asc(S.generalLedger.code));
  return { groups, subGroups, ledgers };
}

cashFlowClassesRouter.get("/", wrap(async (req, res) => { res.json(await accounts(companyOf(req))); }));

cashFlowClassesRouter.put("/", wrap(async (req, res) => {
  const companyId = companyOf(req);
  const { level, cashFlowClass } = req.body ?? {};
  const id = whole(req.body?.id, "id");
  if (level !== "group" && level !== "subGroup" && level !== "ledger") throw new HttpError(400, "level must be group, subGroup or ledger.", "level");
  const all = await accounts(companyId);
  const row: { id: number; accountGroupId?: number } | undefined = (level === "group" ? all.groups : level === "subGroup" ? all.subGroups : all.ledgers).find((r) => r.id === id);
  if (!row) throw new HttpError(404, "Account not found for this company.", "id");
  const type = all.groups.find((g) => g.id === (level === "group" ? id : row.accountGroupId))!.type;
  if (cashFlowClass !== null && !classesFor(type).includes(cashFlowClass as CashFlowClass)) throw new HttpError(400, "That cash flow class does not fit this account type.", "cashFlowClass");
  const table = level === "group" ? S.accountGroup : level === "subGroup" ? S.accountSubGroup : S.generalLedger;
  await db.update(table).set({ cashFlowClass }).where(eq(table.id, id));
  res.json({ ok: true });
}));
