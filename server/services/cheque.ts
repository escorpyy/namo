import { and, asc, eq, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "../db";
import { setAuditContext } from "../db/audit";
import * as S from "../db/schema";
import { HttpError } from "../routes/_util";
import { NEXT_STATUS, type ChequeDirection, type ChequeStatus } from "../../shared/cheque";
import { type Tx, assertBranch, parseDate, resolveFiscalYear, today } from "./purchase/common";
import { createVoucher, deleteVoucher, ledgerBalance, reverseVoucher } from "./cashBankVoucher";
import { formatPaise } from "../../shared/cashBankVoucher";
import { toCents } from "../../shared/decimal";
import { leaves } from "../../shared/cheque";
import { nextCode } from "../../shared/codeRules";
import { lockCompanyMasters } from "./masterWriteLock";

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
      followUp: S.cheque.followUp, nextFollowUpDate: S.cheque.nextFollowUpDate, voucherId: S.cheque.voucherId,
      linkedVoucher: sql<string | null>`(select v."voucherNumber" || case when v."isPosted" then '' else ' (draft)' end from "CashBankVoucher" v where v.id = "Cheque"."voucherId")`,
      phone: sql<string>`coalesce(nullif("Party"."mobile", ''), "Party"."phone", '')`,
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
  const templates = await db.select({ name: S.messageTemplate.name, message: S.messageTemplate.message }).from(S.messageTemplate)
    .where(and(eq(S.messageTemplate.companyId, companyId), eq(S.messageTemplate.isActive, true))).orderBy(asc(S.messageTemplate.name));
  // Banks kept as one ledger with a sub-ledger per account: the voucher has to say which account.
  const subAccounts = await db.select({ id: S.subLedger.id, ledgerId: S.subLedger.generalLedgerId, name: S.subLedger.name }).from(S.subLedger)
    .innerJoin(S.generalLedger, eq(S.generalLedger.id, S.subLedger.generalLedgerId))
    .where(and(banksOf(companyId), eq(S.generalLedger.requiresSubLedger, true), eq(S.subLedger.isActive, true))).orderBy(asc(S.subLedger.name));
  return {
    subAccounts,
    rows: rows.map(({ linkedVoucher, ...r }) => ({ ...r, voucherNo: linkedVoucher ?? r.voucherNo })),
    positions: direction === "ISSUED" ? await bankPositions(companyId, branchId, banks.map((b) => b.id)) : [],
    templates, parties, banks, agents, partyBanks, settings,
    books: books.map((b) => ({ bankLedgerId: b.bankLedgerId, ...leaves(b.startNo, b.endNo, used.filter((u) => u.bank === b.bankLedgerId).map((u) => u.no)) })),
    notes: reasons.map((x) => x.name),
    responses: responses.map((x) => x.name),
  };
}

// Money really free in each bank: the posted ledger balance, less cheques we have written that have not reached the ledger yet
// (still pending, or cleared with the voucher left as a draft). Empty when no fiscal year covers today.
async function bankPositions(companyId: number, branchId: number, bankIds: number[]) {
  const asOf = parseDate(today(), "date");
  let fy: { code: string };
  try { fy = await resolveFiscalYear(db as any, companyId, asOf); }
  catch (e) { if (e instanceof HttpError) return []; throw e; }
  const owed = (await db.execute(sql`
    select c."bankLedgerId" as bank, sum(c.amount + c.fee)::text as total from "Cheque" c
    left join "CashBankVoucher" v on v.id = c."voucherId"
    where c."companyId" = ${companyId} and c."branchId" = ${branchId} and c.direction = 'ISSUED'
      and (c.status = 'PENDING' or (c.status = 'CLEARED' and v.id is not null and not v."isPosted"))
    group by c."bankLedgerId"`)) as unknown as { bank: number; total: string }[];
  return Promise.all(bankIds.map(async (bankLedgerId) => {
    const balance = await ledgerBalance(db, { companyId, branchId, fiscalYear: fy.code, generalLedgerId: bankLedgerId, asOf });
    const total = owed.find((o) => o.bank === bankLedgerId)?.total;
    const text = (n: bigint) => (n < 0n ? `-${formatPaise(-n)}` : formatPaise(n));
    return { bankLedgerId, balance: text(balance), pending: total ? Number(total).toFixed(2) : "0.00" };
  }));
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
    if (received && drawerBank) await rememberPartyBank(tx, i.companyId, i.partyId, drawerBank, i.issuerName, i.issuerType);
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

// A bank seen on a party's cheque is added to the Party Bank master, so nobody has to type it there.
async function rememberPartyBank(tx: Tx, companyId: number, partyId: number, bankName: string, issuerName: string, issuerType: string) {
  await lockCompanyMasters(tx, companyId);
  const [old] = await tx.select().from(S.partyBank).where(and(eq(S.partyBank.companyId, companyId), eq(S.partyBank.partyId, partyId), sql`upper(${S.partyBank.bankName}) = ${bankName}`));
  if (old) {
    if (!old.holderType && issuerType) await tx.update(S.partyBank).set({ holderType: issuerType }).where(eq(S.partyBank.id, old.id));
    return;
  }
  const codes = await tx.select({ code: S.partyBank.code }).from(S.partyBank).where(eq(S.partyBank.companyId, companyId));
  await tx.insert(S.partyBank).values({
    companyId, partyId, bankName, code: nextCode("PB", 3, codes.map((c) => c.code)), accountName: issuerName || null, holderType: issuerType || null,
  });
}

async function assertBank(tx: any, companyId: number, id: number) {
  const [b] = await tx.select({ id: S.generalLedger.id }).from(S.generalLedger).where(and(banksOf(companyId), eq(S.generalLedger.id, id)));
  if (!b) throw new HttpError(404, "Active bank ledger not found in this company.", "bankLedgerId");
}

type Cheque = typeof S.cheque.$inferSelect;
type StatusInput = { companyId: number; id: number; status: ChequeStatus; date: string; note: string; bankLedgerId: number | null; bankSubLedgerId: number | null; userId: number | null };

export async function setChequeStatus(i: StatusInput) {
  const date = day(i.date, "date");
  return db.transaction(async (tx) => {
    await setAuditContext(tx, { userId: i.userId });
    const [c] = await tx.select().from(S.cheque).where(and(eq(S.cheque.id, i.id), eq(S.cheque.companyId, i.companyId))).for("update");
    if (!c) throw new HttpError(404, "Cheque not found.");
    if (!NEXT_STATUS[c.direction as ChequeDirection][c.status as ChequeStatus]?.includes(i.status))
      throw new HttpError(409, `A ${c.status.toLowerCase()} cheque cannot be marked ${i.status.toLowerCase()}.`, "status");
    if (date < c.statusDate) throw new HttpError(400, `The date cannot be before the last status date (${c.statusDate}).`, "date");
    if (i.status === "CLEARED" && date < c.chequeDate) throw new HttpError(400, "A cheque cannot clear before its cheque date.", "date");
    const chooses = (i.status === "DEPOSITED" || i.status === "CLEARED") && c.direction === "RECEIVED";
    const bankLedgerId = chooses && i.bankLedgerId ? i.bankLedgerId : c.bankLedgerId;
    if (i.status === "DEPOSITED" && !bankLedgerId) throw new HttpError(400, "Choose the bank it was deposited to.", "bankLedgerId");
    if (chooses && bankLedgerId) await assertBank(tx, i.companyId, bankLedgerId);

    let voucherId = c.voucherId;
    let notice = "";
    // Leaving CLEARED takes the voucher back. If that is not possible (locked period) the status does not change either.
    if (c.status === "CLEARED" && voucherId) {
      notice = await undoVoucher(tx, c, voucherId, date, i);
      voucherId = null;
    }
    await tx.update(S.cheque).set({ status: i.status, statusDate: date, bankLedgerId, voucherId }).where(eq(S.cheque.id, c.id));
    if (i.status === "CLEARED") notice = await makeVoucher(tx, { ...c, bankLedgerId, voucherId }, date, i.userId, i.bankSubLedgerId);
    await tx.insert(S.chequeEvent).values({ chequeId: c.id, status: i.status, eventDate: date, note: i.note.trim(), createdBy: i.userId });
    return { id: c.id, notice };
  });
}

async function undoVoucher(tx: Tx, c: Cheque, voucherId: number, date: string, i: StatusInput) {
  const [v] = await tx.select().from(S.cashBankVoucher).where(eq(S.cashBankVoucher.id, voucherId));
  if (!v) return "";
  if (!v.isPosted) {
    await deleteVoucher(voucherId, c.companyId, { userId: i.userId }, { tx });
    return `Draft voucher ${v.voucherNumber} was deleted.`;
  }
  const [reversed] = await tx.select({ id: S.cashBankVoucher.id }).from(S.cashBankVoucher).where(eq(S.cashBankVoucher.reversalOfId, voucherId));
  if (reversed) return "";
  await reverseVoucher(voucherId, c.companyId, { userId: i.userId }, { tx, date, reason: `Cheque ${c.chequeNumber} marked ${i.status.toLowerCase()}` });
  return `Voucher ${v.voucherNumber} was reversed.`;
}

// Makes a DRAFT voucher for a cleared cheque; the user checks and posts it. A voucher that cannot be made never stops the cheque
// from being marked cleared: the reason is told instead.
async function makeVoucher(tx: Tx, c: Cheque, date: string, userId: number | null, chosenSub: number | null) {
  const received = c.direction === "RECEIVED";
  if (!c.bankLedgerId) return "No voucher made: choose the bank the cheque was deposited to.";
  const [party] = await tx.select({ ledger: S.party.generalLedgerId }).from(S.party).where(eq(S.party.id, c.partyId));
  const [typed] = (await tx.execute(sql`
    select v."voucherNumber" as no from "CashBankVoucher" v
    join "CashBankVoucherLine" b on b."cashBankVoucherId" = v.id and b."isCashBankLine" and b."chequeNumber" = ${c.chequeNumber}
    join "CashBankVoucherLine" l on l."cashBankVoucherId" = v.id and not l."isCashBankLine" and l."generalLedgerId" = ${party.ledger}
    where v."companyId" = ${c.companyId} and v."branchId" = ${c.branchId} and v."reversalOfId" is null
      and not exists (select 1 from "CashBankVoucher" r where r."reversalOfId" = v.id)
      and case when ${received} then l.credit > 0 else l.debit > 0 end limit 1`)) as unknown as { no: string }[];
  if (typed) return `No voucher made: ${typed.no} already has this cheque number.`;

  const amount = formatPaise(toCents(c.amount)), fee = toCents(c.fee);
  const lines = [{ generalLedgerId: party.ledger, receipt: received ? amount : "", payment: received ? "" : amount }];
  let feeNote = "";
  // A ledger that needs a sub-ledger gets its only active one; with several, the voucher is refused and the reason is shown.
  const onlySub = async (ledgerId: number) => {
    const subs = await tx.select({ id: S.subLedger.id }).from(S.subLedger).where(and(eq(S.subLedger.generalLedgerId, ledgerId), eq(S.subLedger.isActive, true))).limit(2);
    const [gl] = await tx.select({ needs: S.generalLedger.requiresSubLedger }).from(S.generalLedger).where(eq(S.generalLedger.id, ledgerId));
    return gl?.needs && subs.length === 1 ? subs[0].id : null;
  };
  if (!received && fee > 0n) {
    const [setting] = await tx.select({ ledger: S.bankSetting.feeLedgerId }).from(S.bankSetting)
      .where(and(eq(S.bankSetting.companyId, c.companyId), eq(S.bankSetting.bankLedgerId, c.bankLedgerId), eq(S.bankSetting.isActive, true)));
    if (setting?.ledger) lines.push({ generalLedgerId: setting.ledger, receipt: "", payment: formatPaise(fee) });
    else feeNote = " The fee was left out: set the Bank Charges Ledger in Our Bank Settings.";
  }
  const bankSub = chosenSub ?? await onlySub(c.bankLedgerId);
  const entries = await Promise.all(lines.map(async (l) => ({ ...l, subLedgerId: await onlySub(l.generalLedgerId) })));
  try {
    // A savepoint, so a refused voucher leaves nothing behind and the status change stays.
    const made = await tx.transaction((sp) => createVoucher({
      companyId: c.companyId, branchId: c.branchId, voucherDate: date, cashBankLedgerId: c.bankLedgerId!, cashBankSubLedgerId: bankSub,
      instrumentType: c.instrument === "IPS" ? "ONLINE_TRANSFER" : "CHEQUE", chequeNumber: c.chequeNumber, chequeDate: c.chequeDate,
      payeeReference: c.issuerName, remarks: `Cheque ${c.chequeNumber} cleared`, lines: entries,
    }, { userId }, { tx: sp as Tx }));
    await tx.update(S.cheque).set({ voucherId: made.id }).where(eq(S.cheque.id, c.id));
    const [v] = await tx.select({ no: S.cashBankVoucher.voucherNumber }).from(S.cashBankVoucher).where(eq(S.cashBankVoucher.id, made.id));
    return `Draft voucher ${v.no} was made. Check and post it.${feeNote}`;
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    return `No voucher made: ${e.message}`;
  }
}

// What the party said about a bounced or overdue cheque, and when to call again. The status does not change.
export async function followUpCheque(i: { companyId: number; id: number; response: string; nextDate: string; userId: number | null }) {
  const nextDate = i.nextDate ? day(i.nextDate, "nextDate") : null;
  return db.transaction(async (tx) => {
    await setAuditContext(tx, { userId: i.userId });
    const [c] = await tx.select().from(S.cheque).where(and(eq(S.cheque.id, i.id), eq(S.cheque.companyId, i.companyId))).for("update");
    if (!c) throw new HttpError(404, "Cheque not found.");
    await tx.update(S.cheque).set({ followUp: i.response, nextFollowUpDate: nextDate }).where(eq(S.cheque.id, c.id));
    await tx.insert(S.chequeEvent).values({
      chequeId: c.id, status: c.status, eventDate: today().toISOString().slice(0, 10), createdBy: i.userId,
      note: `Follow-up: ${i.response}${nextDate ? ` (next ${nextDate})` : ""}`.slice(0, 200),
    });
    return { id: c.id };
  });
}

export async function chequeHistory(companyId: number, id: number) {
  return db.select({ status: S.chequeEvent.status, eventDate: S.chequeEvent.eventDate, note: S.chequeEvent.note })
    .from(S.chequeEvent).innerJoin(S.cheque, eq(S.cheque.id, S.chequeEvent.chequeId))
    .where(and(eq(S.cheque.id, id), eq(S.cheque.companyId, companyId))).orderBy(asc(S.chequeEvent.id));
}
