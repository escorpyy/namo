import { and, eq, sql } from "drizzle-orm";
import * as S from "../db/schema";
import { HttpError } from "../routes/_util";
import { formatPaise } from "../../shared/cashBankVoucher";
import { parseDec, toCents } from "../../shared/decimal";
import { sideOf, type SettlementKind } from "./billSettlement";
import { type Actor, type Opts, type Tx, inActorTx, optDate, parseDate } from "./purchase/common";

// Opening bills: the old unpaid bills behind a customer's / vendor's opening balance. They post nothing.
// A bill can be deleted (and entered again) until a voucher settles it; it is never edited.
type Reader = Pick<Tx, "execute">;
export type OpeningBillInput = { companyId: number; branchId: number; generalLedgerId: number; kind: SettlementKind; billNumber: unknown; billDate: unknown; dueDate?: unknown; amount: unknown };

export async function listOpeningBills(db_: Reader, o: { companyId: number; kind: SettlementKind; generalLedgerId: number }) {
  const rows = (await db_.execute(sql`
    select id, "billNumber" as number, to_char("billDate",'YYYY-MM-DD') as date, to_char("dueDate",'YYYY-MM-DD') as "dueDate", amount::text as amount,
           exists (select 1 from "BillSettlement" bs where bs."openingBillId" = "OpeningBill".id) as used
      from "OpeningBill" where "companyId" = ${o.companyId} and "generalLedgerId" = ${o.generalLedgerId} and side = ${sideOf(o.kind)} order by "billDate", id`)) as any[];
  const list = rows.map((r) => ({ id: r.id as number, number: r.number as string, date: r.date as string, dueDate: (r.dueDate ?? null) as string | null, amount: formatPaise(toCents(r.amount)), used: !!r.used }));
  return { rows: list, total: formatPaise(list.reduce((a, r) => a + toCents(r.amount), 0n)) };
}

export const addOpeningBill = (o: OpeningBillInput, actor: Actor, opts: Opts = {}) =>
  inActorTx(actor, opts.tx, async (tx) => {
    const billNumber = String(o.billNumber ?? "").trim();
    if (!billNumber || billNumber.length > 30) throw new HttpError(400, "Enter the bill number (30 characters at most).", "billNumber");
    const billDate = parseDate(o.billDate as string, "billDate");
    const dueDate = optDate(o.dueDate as string, "dueDate");
    if (dueDate && String(dueDate) < String(billDate)) throw new HttpError(400, "The due date cannot be before the bill date.", "dueDate");
    const txt = String(o.amount ?? "").trim();
    if (!parseDec(txt) || toCents(txt) <= 0n) throw new HttpError(400, "The amount must be a number more than zero.", "amount");
    const [gl] = await tx.select({ glType: S.generalLedger.glType }).from(S.generalLedger).where(and(eq(S.generalLedger.id, o.generalLedgerId), eq(S.generalLedger.companyId, o.companyId)));
    const wanted = o.kind === "SALES_INVOICE" ? "CUSTOMER" : "VENDOR";
    if (!gl || gl.glType !== wanted) throw new HttpError(400, `Choose a ${wanted.toLowerCase()} ledger of this company.`, "generalLedgerId");
    const [br] = await tx.select({ id: S.branch.id }).from(S.branch).where(and(eq(S.branch.id, o.branchId), eq(S.branch.companyId, o.companyId)));
    if (!br) throw new HttpError(404, "Branch not found in this company.", "branchId");
    const side = sideOf(o.kind);
    const [dup] = await tx.select({ id: S.openingBill.id }).from(S.openingBill)
      .where(and(eq(S.openingBill.generalLedgerId, o.generalLedgerId), eq(S.openingBill.side, side), eq(S.openingBill.billNumber, billNumber)));
    if (dup) throw new HttpError(409, `Opening bill ${billNumber} is already entered for this account.`, "billNumber");
    const [row] = await tx.insert(S.openingBill).values({
      companyId: o.companyId, branchId: o.branchId, generalLedgerId: o.generalLedgerId, side, billNumber,
      billDate: String(o.billDate), dueDate: dueDate ? String(o.dueDate) : null, amount: formatPaise(toCents(txt)), createdBy: actor.userId ?? null,
    }).returning({ id: S.openingBill.id });
    return { id: row.id };
  });

export const removeOpeningBill = (o: { companyId: number; id: number }, actor: Actor, opts: Opts = {}) =>
  inActorTx(actor, opts.tx, async (tx) => {
    const [row] = await tx.select({ id: S.openingBill.id }).from(S.openingBill).where(and(eq(S.openingBill.id, o.id), eq(S.openingBill.companyId, o.companyId)));
    if (!row) throw new HttpError(404, "That opening bill was not found in this company.");
    const used = await tx.select({ id: S.billSettlement.id }).from(S.billSettlement).where(eq(S.billSettlement.openingBillId, o.id)).limit(1);
    if (used.length) throw new HttpError(409, "A voucher settles this bill (draft or posted), so it cannot be deleted.");
    await tx.delete(S.openingBill).where(eq(S.openingBill.id, o.id));
    return { id: o.id };
  });
