import { and, asc, eq, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "../db";
import { setAuditContext } from "../db/audit";
import * as S from "../db/schema";
import { HttpError } from "../routes/_util";
import { NEXT_STATUS, type ChequeDirection, type ChequeStatus } from "../../shared/cheque";
import { assertBranch, parseDate } from "./purchase/common";
import { leaves } from "../../shared/cheque";

export type ChequeInput = {
  companyId: number; branchId: number; direction: ChequeDirection; partyId: number; bankLedgerId: number | null;
  drawerBank: string; refNo: string; issuerName: string; issuerType: string; agentId: number | null; instrument: string; fee: string; chequeNumber: string; chequeDate: string; amount: string; entryDate: string; remarks: string; userId: number | null;
};

const day = (v: string, field: string) => parseDate(v, field).toISOString().slice(0, 10);
const banksOf = (companyId: number) => and(eq(S.generalLedger.companyId, companyId), eq(S.generalLedger.isCashOrBank, true),
  eq(S.generalLedger.postsToCashBook, false), eq(S.generalLedger.isActive, true));

export async function listCheques(companyId: number, branchId: number, direction: ChequeDirection) {
  await assertBranch(db as any, companyId, branchId);
  const partyLedger = alias(S.generalLedger, "partyLedger"); // a party's name is its ledger's name
  const [rows, parties, banks] = await Promise.all([
    db.select({
      id: S.cheque.id, partyId: S.cheque.partyId, party: partyLedger.name, bankLedgerId: S.cheque.bankLedgerId, bank: S.generalLedger.name,
      drawerBank: S.cheque.drawerBank, chequeNumber: S.cheque.chequeNumber, chequeDate: S.cheque.chequeDate,
      amount: S.cheque.amount, refNo: S.cheque.refNo, issuerName: S.cheque.issuerName, issuerType: S.cheque.issuerType,
      agentId: S.cheque.agentId, agent: S.agent.name, instrument: S.cheque.instrument, fee: S.cheque.fee,
      // Rasid / voucher number: posted, unreversed Cash / Bank Vouchers carrying this cheque number for this party, in the same direction.
      voucherNo: sql<string | null>`(select string_agg(distinct v."voucherNumber", ', ') from "CashBankVoucher" v
        join "CashBankVoucherLine" b on b."cashBankVoucherId" = v.id and b."isCashBankLine" and b."chequeNumber" = "Cheque"."chequeNumber"
        join "CashBankVoucherLine" l on l."cashBankVoucherId" = v.id and not l."isCashBankLine" and l."generalLedgerId" = "Party"."generalLedgerId"
        where v."companyId" = "Cheque"."companyId" and v."branchId" = "Cheque"."branchId" and v."isPosted" and v."reversalOfId" is null
          and not exists (select 1 from "CashBankVoucher" r where r."reversalOfId" = v.id)
          and case when "Cheque".direction = 'RECEIVED' then l.credit > 0 else l.debit > 0 end)`,
      status: S.cheque.status, statusDate: S.cheque.statusDate, remarks: S.cheque.remarks,
    }).from(S.cheque)
      .innerJoin(S.party, eq(S.party.id, S.cheque.partyId))
      .innerJoin(partyLedger, eq(partyLedger.id, S.party.generalLedgerId))
      .leftJoin(S.generalLedger, eq(S.generalLedger.id, S.cheque.bankLedgerId))
      .leftJoin(S.agent, eq(S.agent.id, S.cheque.agentId))
      .where(and(eq(S.cheque.companyId, companyId), eq(S.cheque.branchId, branchId), eq(S.cheque.direction, direction)))
      .orderBy(asc(S.cheque.chequeDate), asc(S.cheque.id)),
    db.select({ id: S.party.id, code: S.generalLedger.code, name: S.generalLedger.name }).from(S.party)
      .innerJoin(S.generalLedger, eq(S.generalLedger.id, S.party.generalLedgerId))
      .where(and(eq(S.party.companyId, companyId), eq(S.generalLedger.isActive, true))).orderBy(asc(S.generalLedger.name)),
    db.select({ id: S.generalLedger.id, code: S.generalLedger.code, name: S.generalLedger.name }).from(S.generalLedger).where(banksOf(companyId)).orderBy(asc(S.generalLedger.name)),
  ]);
  const agents = await db.select({ id: S.agent.id, code: S.agent.code, name: S.agent.name }).from(S.agent)
    .where(eq(S.agent.companyId, companyId)).orderBy(asc(S.agent.name));
  const [partyBanks, settings, books, used, reasons, responses] = await Promise.all([
    db.select().from(S.partyBank).where(and(eq(S.partyBank.companyId, companyId), eq(S.partyBank.isActive, true))).orderBy(asc(S.partyBank.code)),
    db.select().from(S.bankSetting).where(and(eq(S.bankSetting.companyId, companyId), eq(S.bankSetting.isActive, true))),
    db.select().from(S.chequeBook).where(and(eq(S.chequeBook.companyId, companyId), eq(S.chequeBook.isActive, true))).orderBy(asc(S.chequeBook.code)),
    // A leaf is used in whichever branch it was written, so this is company-wide.
    db.select({ bank: S.cheque.bankLedgerId, no: S.cheque.chequeNumber }).from(S.cheque)
      .where(and(eq(S.cheque.companyId, companyId), eq(S.cheque.direction, "ISSUED"), eq(S.cheque.instrument, "CHEQUE"))),
    db.select({ name: S.bounceReason.name }).from(S.bounceReason).where(and(eq(S.bounceReason.companyId, companyId), eq(S.bounceReason.isActive, true))),
    db.select({ name: S.followUpResponse.name }).from(S.followUpResponse).where(and(eq(S.followUpResponse.companyId, companyId), eq(S.followUpResponse.isActive, true))),
  ]);
  return {
    rows, parties, banks, agents, partyBanks, settings,
    books: books.map((b) => ({ bankLedgerId: b.bankLedgerId, ...leaves(b.startNo, b.endNo, used.filter((u) => u.bank === b.bankLedgerId).map((u) => u.no)) })),
    notes: [...reasons, ...responses].map((x) => x.name),
  };
}

// One writer for add and edit. Only a pending cheque can be edited; its direction and branch never change.
export async function saveCheque(i: ChequeInput, id?: number) {
  await assertBranch(db as any, i.companyId, i.branchId);
  const chequeDate = day(i.chequeDate, "chequeDate"), entryDate = day(i.entryDate, "entryDate");
  return db.transaction(async (tx) => {
    await setAuditContext(tx, { userId: i.userId });
    let direction = i.direction;
    if (id) {
      const [old] = await tx.select().from(S.cheque).where(and(eq(S.cheque.id, id), eq(S.cheque.companyId, i.companyId))).for("update");
      if (!old) throw new HttpError(404, "Cheque not found.");
      if (old.status !== "PENDING") throw new HttpError(409, "Only a pending cheque can be edited. Change its status to Pending first.");
      direction = old.direction as ChequeDirection;
    }
    const received = direction === "RECEIVED";
    const [p] = await tx.select({ id: S.party.id }).from(S.party).where(and(eq(S.party.id, i.partyId), eq(S.party.companyId, i.companyId)));
    if (!p) throw new HttpError(404, "Party not found in this company.", "partyId");
    if (!received && !i.bankLedgerId) throw new HttpError(400, "Select the bank the cheque is drawn on.", "bankLedgerId");
    if (i.bankLedgerId) await assertBank(tx, i.companyId, i.bankLedgerId);
    if (i.agentId) {
      const [a] = await tx.select({ id: S.agent.id }).from(S.agent).where(and(eq(S.agent.id, i.agentId), eq(S.agent.companyId, i.companyId)));
      if (!a) throw new HttpError(404, "Agent not found in this company.", "agentId");
    }
    const number = i.chequeNumber.trim(), drawerBank = received ? i.drawerBank.trim().toUpperCase() : "";
    const [dup] = await tx.select({ id: S.cheque.id }).from(S.cheque).where(and(
      eq(S.cheque.companyId, i.companyId), eq(S.cheque.direction, direction), eq(S.cheque.chequeNumber, number),
      id ? ne(S.cheque.id, id) : undefined,
      received ? and(eq(S.cheque.partyId, i.partyId), eq(S.cheque.drawerBank, drawerBank), sql`${S.cheque.status} <> 'CANCELLED'`)
        : eq(S.cheque.bankLedgerId, i.bankLedgerId!),
    ));
    if (dup) throw new HttpError(409, `Cheque ${number} is already in the register.`, "chequeNumber");
    const values = {
      partyId: i.partyId, bankLedgerId: i.bankLedgerId, drawerBank, chequeNumber: number, chequeDate, amount: i.amount,
      refNo: i.refNo, issuerName: i.issuerName, issuerType: i.issuerType, agentId: i.agentId, remarks: i.remarks,
      instrument: received ? "CHEQUE" : i.instrument, fee: received ? "0" : i.fee,
    };
    if (id) {
      await tx.update(S.cheque).set(values).where(eq(S.cheque.id, id));
      return { id };
    }
    const [row] = await tx.insert(S.cheque).values({
      ...values, companyId: i.companyId, branchId: i.branchId, direction, statusDate: entryDate, createdBy: i.userId,
    }).returning({ id: S.cheque.id });
    await tx.insert(S.chequeEvent).values({ chequeId: row.id, status: "PENDING", eventDate: entryDate, createdBy: i.userId });
    return row;
  });
}

async function assertBank(tx: any, companyId: number, id: number) {
  const [b] = await tx.select({ id: S.generalLedger.id }).from(S.generalLedger).where(and(banksOf(companyId), eq(S.generalLedger.id, id)));
  if (!b) throw new HttpError(404, "Active bank ledger not found in this company.", "bankLedgerId");
}

export async function setChequeStatus(i: { companyId: number; id: number; status: ChequeStatus; date: string; note: string; bankLedgerId: number | null; userId: number | null }) {
  const date = day(i.date, "date");
  return db.transaction(async (tx) => {
    await setAuditContext(tx, { userId: i.userId });
    const [c] = await tx.select().from(S.cheque).where(and(eq(S.cheque.id, i.id), eq(S.cheque.companyId, i.companyId))).for("update");
    if (!c) throw new HttpError(404, "Cheque not found.");
    if (!NEXT_STATUS[c.direction as ChequeDirection][c.status as ChequeStatus]?.includes(i.status))
      throw new HttpError(409, `A ${c.status.toLowerCase()} cheque cannot be marked ${i.status.toLowerCase()}.`, "status");
    if (date < c.statusDate) throw new HttpError(400, `The date cannot be before the last status date (${c.statusDate}).`, "date");
    if (i.status === "CLEARED" && date < c.chequeDate) throw new HttpError(400, "A cheque cannot clear before its cheque date.", "date");
    const bankLedgerId = i.status === "DEPOSITED" && i.bankLedgerId ? i.bankLedgerId : c.bankLedgerId;
    if (i.status === "DEPOSITED") {
      if (!bankLedgerId) throw new HttpError(400, "Choose the bank it was deposited to.", "bankLedgerId");
      await assertBank(tx, i.companyId, bankLedgerId);
    }
    await tx.update(S.cheque).set({ status: i.status, statusDate: date, bankLedgerId }).where(eq(S.cheque.id, c.id));
    await tx.insert(S.chequeEvent).values({ chequeId: c.id, status: i.status, eventDate: date, note: i.note.trim(), createdBy: i.userId });
    return { id: c.id };
  });
}

export async function chequeHistory(companyId: number, id: number) {
  return db.select({ status: S.chequeEvent.status, eventDate: S.chequeEvent.eventDate, note: S.chequeEvent.note })
    .from(S.chequeEvent).innerJoin(S.cheque, eq(S.cheque.id, S.chequeEvent.chequeId))
    .where(and(eq(S.cheque.id, id), eq(S.cheque.companyId, companyId))).orderBy(asc(S.chequeEvent.id));
}
