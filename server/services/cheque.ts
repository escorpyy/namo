import { and, asc, desc, eq, ne, sql, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "../db";
import { setAuditContext } from "../db/audit";
import * as S from "../db/schema";
import { HttpError } from "../routes/_util";
import { allowedNext, type ChequeDirection, type ChequeStatus } from "../../shared/cheque";
import { type Tx, assertBranch, parseDate, resolveFiscalYear, today } from "./purchase/common";
import { createVoucher, deleteVoucher, ledgerBalance, nextVoucherNumber } from "./cashBankVoucher";
import { formatPaise } from "../../shared/cashBankVoucher";
import { toCents } from "../../shared/decimal";
import { leaves } from "../../shared/cheque";
import { nextCode } from "../../shared/codeRules";
import { lockCompanyMasters } from "./masterWriteLock";

export type ChequeInput = {
  companyId: number; branchId: number; direction: ChequeDirection; partyId: number; bankLedgerId: number | null;
  drawerBank: string; refNo: string; issuerName: string; issuerType: string; agentId: number | null; instrument: string; fee: string; voucherNumber?: string; chequeNumber: string; chequeDate: string; amount: string; entryDate: string; remarks: string; userId: number | null;
};

const day = (v: string, field: string) => parseDate(v, field).toISOString().slice(0, 10);
// a voucher counts while it is posted and not reversed
const live = (v: string) => sql.raw(`${v}."isPosted" and not exists (select 1 from "CashBankVoucher" r where r."reversalOfId" = ${v}.id and r."isPosted")`);
const cashOrBankOf = (companyId: number) => and(eq(S.generalLedger.companyId, companyId), eq(S.generalLedger.isCashOrBank, true), eq(S.generalLedger.isActive, true));
const banksOf = (companyId: number) => and(eq(S.generalLedger.companyId, companyId), eq(S.generalLedger.isCashOrBank, true),
  eq(S.generalLedger.postsToCashBook, false), eq(S.generalLedger.isActive, true));

export async function listCheques(companyId: number, branchId: number | number[] | undefined, direction: ChequeDirection) {
  if (typeof branchId === "number") await assertBranch(db as any, companyId, branchId);
  const partyLedger = alias(S.generalLedger, "partyLedger"); // a party's name is its ledger's name
  const [rows, parties, banks] = await Promise.all([
    db.select({
      id: S.cheque.id, branchId: S.cheque.branchId, branchName: sql<string>`(select name from "Branch" where id = "Cheque"."branchId")`, partyId: S.cheque.partyId, party: partyLedger.name, bankLedgerId: S.cheque.bankLedgerId, bank: S.generalLedger.name,
      drawerBank: S.cheque.drawerBank, chequeNumber: S.cheque.chequeNumber, chequeDate: S.cheque.chequeDate,
      amount: S.cheque.amount, refNo: S.cheque.refNo, issuerName: S.cheque.issuerName, issuerType: S.cheque.issuerType,
      agentId: S.cheque.agentId, agent: S.agent.name, instrument: S.cheque.instrument, fee: S.cheque.fee,
      followUp: S.cheque.followUp, nextFollowUpDate: S.cheque.nextFollowUpDate, voucherId: S.cheque.voucherId,
      reserved: S.cheque.voucherNumber,
      paid: sql<string>`coalesce((select sum(p.amount) from "ChequePayment" p join "CashBankVoucher" v on v.id = p."voucherId" where p."chequeId" = "Cheque".id and ${live("v")}), 0)::numeric(14,2)::text`,
      paidVouchers: sql<string | null>`(select string_agg(v."voucherNumber", ', ' order by p.id) from "ChequePayment" p join "CashBankVoucher" v on v.id = p."voucherId" where p."chequeId" = "Cheque".id and ${live("v")})`,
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
      .where(and(eq(S.cheque.companyId, companyId), branchId === undefined ? undefined : inArray(S.cheque.branchId, [branchId].flat()), eq(S.cheque.direction, direction)))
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
    .where(and(cashOrBankOf(companyId), eq(S.generalLedger.requiresSubLedger, true), eq(S.subLedger.isActive, true))).orderBy(asc(S.subLedger.name));
  return {
    subAccounts,
    rows: rows.map(({ linkedVoucher, paidVouchers, ...r }) => ({ ...r, voucherNo: paidVouchers ?? linkedVoucher ?? r.voucherNo ?? (r.reserved || null) })),
    payLedgers: await db.select({ id: S.generalLedger.id, code: S.generalLedger.code, name: S.generalLedger.name, cash: S.generalLedger.postsToCashBook, requiresSubLedger: S.generalLedger.requiresSubLedger })
      .from(S.generalLedger).where(cashOrBankOf(companyId)).orderBy(asc(S.generalLedger.name)),
    positions: direction === "ISSUED" ? await positionsOver(companyId, branchId, banks.map((b) => b.id)) : [],
    templates, parties, banks, agents, partyBanks, settings,
    books: books.map((b) => ({ bankLedgerId: b.bankLedgerId, ...leaves(b.startNo, b.endNo, used.filter((u) => u.bank === b.bankLedgerId).map((u) => u.no)) })),
    notes: reasons.map((x) => x.name),
    responses: responses.map((x) => x.name),
  };
}

// Over several branches, each branch's position is worked out on its own and the money added per bank.
async function positionsOver(companyId: number, branchId: number | number[] | undefined, bankIds: number[]) {
  const ids = branchId === undefined
    ? (await db.select({ id: S.branch.id }).from(S.branch).where(eq(S.branch.companyId, companyId))).map((b) => b.id)
    : [branchId].flat();
  const byBank = new Map<number, { bankLedgerId: number; balance: string; pending: string }>();
  for (const id of ids) for (const p of await bankPositions(companyId, id, bankIds)) {
    const sum = byBank.get(p.bankLedgerId);
    if (!sum) byBank.set(p.bankLedgerId, { ...p });
    else for (const k of ["balance", "pending"] as const) sum[k] = (Number(sum[k]) + Number(p[k])).toFixed(2);
  }
  return [...byBank.values()];
}

// Money really free in each bank: the posted ledger balance, less cheques we have written that have not reached the ledger yet
// (still pending, or cleared with the voucher left as a draft). Empty when no fiscal year covers today.
async function bankPositions(companyId: number, branchId: number, bankIds: number[]) {
  const asOf = parseDate(today(), "date");
  let fy: { code: string };
  try { fy = await resolveFiscalYear(db as any, companyId, asOf); }
  catch (e) { if (e instanceof HttpError) return []; throw e; }
  const owed = (await db.execute(sql`
    select c."bankLedgerId" as bank, sum(c.amount + c.fee - coalesce((select sum(p.amount) from "ChequePayment" p join "CashBankVoucher" pv on pv.id = p."voucherId"
      where p."chequeId" = c.id and ${live("pv")}), 0))::text as total from "Cheque" c
    left join "CashBankVoucher" v on v.id = c."voucherId"
    where c."companyId" = ${companyId} and c."branchId" = ${branchId} and c.direction = 'ISSUED'
      and (c.status in ('PENDING','PARTIAL') or (c.status = 'CLEARED' and v.id is not null and not v."isPosted"))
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
    let direction = i.direction, kept = "";
    if (id) {
      const [old] = await tx.select().from(S.cheque).where(and(eq(S.cheque.id, id), eq(S.cheque.companyId, i.companyId))).for("update");
      if (!old) throw new HttpError(404, "Cheque not found.");
      if (old.status !== "PENDING") throw new HttpError(409, "Only a pending cheque can be edited. Change its status to Pending first.");
      direction = old.direction as ChequeDirection;
      kept = old.voucherNumber;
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
    let voucherNumber = i.voucherNumber?.trim() || kept;
    if (voucherNumber && voucherNumber !== kept) await assertNumberFree(tx, i.branchId, voucherNumber, id ?? 0);
    if (!voucherNumber) voucherNumber = await numberFor(tx, i.companyId, i.branchId, entryDate);
    const values = {
      voucherNumber,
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
type StatusInput = {
  companyId: number; id: number; status: ChequeStatus; date: string; note: string; bankLedgerId: number | null; bankSubLedgerId: number | null; userId: number | null;
  voucherNumber?: string; amount?: string; instrumentType?: string;
};

// The next voucher number of the date's fiscal year; "" when no fiscal year covers the date (the voucher is then numbered when made).
async function numberFor(tx: Tx, companyId: number, branchId: number, date: string) {
  let fy: { code: string };
  try { fy = await resolveFiscalYear(tx, companyId, parseDate(date, "date")); }
  catch (e) { if (e instanceof HttpError) return ""; throw e; }
  return nextVoucherNumber(tx, branchId, fy.code);
}

// A kept number is used again only in its own fiscal year.
async function numberOfCheque(tx: Tx, c: Cheque, date: string) {
  const next = await numberFor(tx, c.companyId, c.branchId, date);
  if (!c.voucherNumber) return next;
  const [used] = await tx.select({ id: S.cashBankVoucher.id }).from(S.cashBankVoucher)
    .where(and(eq(S.cashBankVoucher.branchId, c.branchId), eq(S.cashBankVoucher.voucherNumber, c.voucherNumber)));
  const otherYear = c.voucherNumber.startsWith("CBV-") && !!next && c.voucherNumber.replace(/\d+$/, "") !== next.replace(/\d+$/, "");
  return used || otherYear ? next : c.voucherNumber;
}

async function assertNumberFree(tx: Tx, branchId: number, number: string, chequeId: number) {
  const [taken] = (await tx.execute(sql`
    select 1 from "CashBankVoucher" where "branchId" = ${branchId} and "voucherNumber" = ${number}
    union all select 1 from "Cheque" where "branchId" = ${branchId} and "voucherNumber" = ${number} and id <> ${chequeId}`)) as unknown as unknown[];
  if (taken) throw new HttpError(409, `Voucher number ${number} is already used.`, "voucherNumber");
}

export async function suggestVoucherNumber(companyId: number, branchId: number, date: string, chequeId: number | null) {
  await assertBranch(db as any, companyId, branchId);
  const on = day(date, "date");
  return db.transaction(async (tx) => {
    if (!chequeId) return numberFor(tx, companyId, branchId, on);
    const [c] = await tx.select().from(S.cheque).where(and(eq(S.cheque.id, chequeId), eq(S.cheque.companyId, companyId), eq(S.cheque.branchId, branchId)));
    if (!c) throw new HttpError(404, "Cheque not found.");
    return numberOfCheque(tx, c, on);
  });
}

async function paidOn(tx: Tx, chequeId: number) {
  const [r] = (await tx.execute(sql`select coalesce(sum(p.amount), 0)::text as n from "ChequePayment" p
    join "CashBankVoucher" v on v.id = p."voucherId" where p."chequeId" = ${chequeId} and ${live("v")}`)) as unknown as { n: string }[];
  return toCents(r.n);
}

export async function setChequeStatus(i: StatusInput) {
  const date = day(i.date, "date");
  return db.transaction(async (tx) => {
    await setAuditContext(tx, { userId: i.userId });
    const [c] = await tx.select().from(S.cheque).where(and(eq(S.cheque.id, i.id), eq(S.cheque.companyId, i.companyId))).for("update");
    if (!c) throw new HttpError(404, "Cheque not found.");
    const paid = await paidOn(tx, c.id), amount = toCents(c.amount);
    if (!allowedNext(c.direction as ChequeDirection, c.status as ChequeStatus, paid, amount).includes(i.status)) {
      throw new HttpError(409, c.status === "CLEARED" && paid > 0n
        ? "This cheque is cleared and locked. Reverse its voucher in Cash / Bank Voucher to change it."
        : `A ${c.status.toLowerCase()} cheque cannot be marked ${i.status.toLowerCase()}.`, "status");
    }
    if (date < c.statusDate) throw new HttpError(400, `The date cannot be before the last status date (${c.statusDate}).`, "date");
    if (i.status === "CLEARED" && date < c.chequeDate) throw new HttpError(400, "A cheque cannot clear before its cheque date.", "date");
    const pays = i.status === "PARTIAL" || i.status === "CLEARED";
    const chooses = c.direction === "RECEIVED" && (i.status === "DEPOSITED" || i.status === "CLEARED");
    const bankLedgerId = chooses && i.bankLedgerId ? i.bankLedgerId : c.bankLedgerId;
    if (i.status === "DEPOSITED" && !bankLedgerId) throw new HttpError(400, "Choose the bank it was deposited to.", "bankLedgerId");
    if (chooses && bankLedgerId) await assertBank(tx, i.companyId, bankLedgerId);

    let voucherId = c.voucherId;
    let notice = "";
    // A draft voucher left by the register goes with the status that made it.
    if (voucherId && paid === 0n) {
      const [v] = await tx.select().from(S.cashBankVoucher).where(eq(S.cashBankVoucher.id, voucherId));
      if (v && !v.isPosted) {
        await deleteVoucher(voucherId, c.companyId, { userId: i.userId }, { tx });
        notice = `Draft voucher ${v.voucherNumber} was deleted.`;
      }
      voucherId = null;
    }

    let status = i.status, note = i.note.trim(), voucherNumber = c.voucherNumber;
    if (pays) {
      const balance = amount - paid;
      let part = balance;
      if (status === "PARTIAL") {
        part = /^\d{1,12}(\.\d{1,2})?$/.test(i.amount ?? "") ? toCents(i.amount!) : 0n;
        if (part <= 0n) throw new HttpError(400, "Enter the amount paid now.", "amount");
        if (part > balance) throw new HttpError(400, `Only ${formatPaise(balance)} is left on this cheque.`, "amount");
        if (part === balance) status = "CLEARED"; // the last part clears it
      }
      const made = await postPayment(tx, { ...c, bankLedgerId }, { ...i, status, date, part, first: paid === 0n, final: status === "CLEARED", asPart: i.status === "PARTIAL" });
      voucherId = made.voucherId;
      notice = made.notice;
      note = [status === "PARTIAL" || paid > 0n ? `Paid ${formatPaise(part)}` : "", made.number, note].filter(Boolean).join(" · ").slice(0, 200);
    }
    // A cheque that will never be paid gives its unused number back.
    if (status === "RETURNED" || status === "CANCELLED") voucherNumber = "";
    await tx.update(S.cheque).set({ status, statusDate: date, bankLedgerId, voucherId, voucherNumber }).where(eq(S.cheque.id, c.id));
    await tx.insert(S.chequeEvent).values({ chequeId: c.id, status, eventDate: date, note, createdBy: i.userId });
    return { id: c.id, notice };
  });
}

// Posts the Cash / Bank Voucher of a clearing or a part payment. A voucher that cannot be posted stops the status change.
async function postPayment(tx: Tx, c: Cheque, i: StatusInput & { part: bigint; first: boolean; final: boolean; asPart: boolean }) {
  const received = c.direction === "RECEIVED";
  const [party] = await tx.select({ ledger: S.party.generalLedgerId }).from(S.party).where(eq(S.party.id, c.partyId));
  // Already entered by hand in Cash / Bank Voucher: link that voucher instead of paying twice.
  if (i.first && i.final) {
    const [typed] = (await tx.execute(sql`
      select v.id, v."voucherNumber" as no, v."isPosted" as posted from "CashBankVoucher" v
      join "CashBankVoucherLine" b on b."cashBankVoucherId" = v.id and b."isCashBankLine" and b."chequeNumber" = ${c.chequeNumber}
      join "CashBankVoucherLine" l on l."cashBankVoucherId" = v.id and not l."isCashBankLine" and l."generalLedgerId" = ${party.ledger}
      where v."companyId" = ${c.companyId} and v."branchId" = ${c.branchId} and v."reversalOfId" is null
        and not exists (select 1 from "CashBankVoucher" r where r."reversalOfId" = v.id)
        and not exists (select 1 from "ChequePayment" p where p."voucherId" = v.id)
        and case when ${received} then l.credit > 0 else l.debit > 0 end limit 1`)) as unknown as { id: number; no: string; posted: boolean }[];
    if (typed && !typed.posted) throw new HttpError(409, `Draft voucher ${typed.no} already has this cheque number. Post or delete it first.`, "voucherNumber");
    if (typed) {
      await tx.insert(S.chequePayment).values({ chequeId: c.id, voucherId: typed.id, amount: formatPaise(i.part) });
      return { voucherId: typed.id, number: typed.no, notice: `${typed.no} already has this cheque number, so no new voucher was made.` };
    }
  }

  // Clearing goes through the bank; a part payment may come through any cash or bank ledger.
  const ledgerId = i.asPart ? i.bankLedgerId ?? c.bankLedgerId : c.bankLedgerId;
  if (!ledgerId) throw new HttpError(400, "Choose the cash / bank ledger.", "bankLedgerId");
  const byCheque = i.asPart ? i.instrumentType || "OTHER" : c.instrument === "IPS" ? "ONLINE_TRANSFER" : "CHEQUE";

  const value = formatPaise(i.part), fee = toCents(c.fee);
  const narration = `Cheque ${c.chequeNumber} ${i.final ? "cleared" : "part payment"}`;
  const lines = [{ generalLedgerId: party.ledger, receipt: received ? value : "", payment: received ? "" : value }];
  let feeNote = "";
  // A ledger that needs a sub-ledger gets its only active one; with several, one has to be named.
  const onlySub = async (id: number) => {
    const subs = await tx.select({ id: S.subLedger.id }).from(S.subLedger).where(and(eq(S.subLedger.generalLedgerId, id), eq(S.subLedger.isActive, true))).limit(2);
    const [gl] = await tx.select({ needs: S.generalLedger.requiresSubLedger }).from(S.generalLedger).where(eq(S.generalLedger.id, id));
    return gl?.needs && subs.length === 1 ? subs[0].id : null;
  };
  if (i.final && !received && fee > 0n) {
    const [setting] = await tx.select({ ledger: S.bankSetting.feeLedgerId }).from(S.bankSetting)
      .where(and(eq(S.bankSetting.companyId, c.companyId), eq(S.bankSetting.bankLedgerId, c.bankLedgerId ?? ledgerId), eq(S.bankSetting.isActive, true)));
    if (setting?.ledger) lines.push({ generalLedgerId: setting.ledger, receipt: "", payment: formatPaise(fee) });
    else feeNote = " The fee was left out: set the Bank Charges Ledger in Our Bank Settings.";
  }
  const bankSub = i.bankSubLedgerId ?? await onlySub(ledgerId);
  const entries = await Promise.all(lines.map(async (l) => ({ ...l, narration, subLedgerId: await onlySub(l.generalLedgerId) })));

  let number = i.voucherNumber?.trim() || "";
  if (number) await assertNumberFree(tx, c.branchId, number, c.id);
  else number = await numberOfCheque(tx, c, i.date);
  const made = await createVoucher({
    companyId: c.companyId, branchId: c.branchId, voucherDate: i.date, cashBankLedgerId: ledgerId, cashBankSubLedgerId: bankSub,
    instrumentType: byCheque, chequeNumber: c.chequeNumber, chequeDate: c.chequeDate,
    payeeReference: c.issuerName, remarks: narration, lines: entries,
  }, { userId: i.userId }, { tx, post: true, voucherNumber: number });
  await tx.insert(S.chequePayment).values({ chequeId: c.id, voucherId: made.id, amount: value });
  const [v] = await tx.select({ no: S.cashBankVoucher.voucherNumber }).from(S.cashBankVoucher).where(eq(S.cashBankVoucher.id, made.id));
  return { voucherId: made.id, number: v.no, notice: `Voucher ${v.no} was posted.${feeNote}` };
}

// Corrects the date of the current status. A status with a voucher keeps the voucher's date.
export async function setStatusDate(i: { companyId: number; id: number; date: string; userId: number | null }) {
  const date = day(i.date, "date");
  return db.transaction(async (tx) => {
    await setAuditContext(tx, { userId: i.userId });
    const [c] = await tx.select().from(S.cheque).where(and(eq(S.cheque.id, i.id), eq(S.cheque.companyId, i.companyId))).for("update");
    if (!c) throw new HttpError(404, "Cheque not found.");
    if ((c.status === "CLEARED" || c.status === "PARTIAL") && await paidOn(tx, c.id) > 0n)
      throw new HttpError(409, "The date of a paid cheque is its voucher date. Reverse the voucher to change it.", "date");
    const [last, before] = await tx.select().from(S.chequeEvent).where(eq(S.chequeEvent.chequeId, c.id)).orderBy(desc(S.chequeEvent.id)).limit(2);
    if (before && date < before.eventDate) throw new HttpError(400, `The date cannot be before the earlier status (${before.eventDate}).`, "date");
    await tx.update(S.cheque).set({ statusDate: date }).where(eq(S.cheque.id, c.id));
    if (last) await tx.update(S.chequeEvent).set({ eventDate: date }).where(eq(S.chequeEvent.id, last.id));
    return { id: c.id };
  });
}

// What the party said about a bounced or overdue cheque, and when to call again. The status does not change.
export async function followUpCheque(i: { companyId: number; id: number; response: string; nextDate: string; userId: number | null }) {
  const nextDate = i.nextDate ? day(i.nextDate, "nextDate") : null;
  return db.transaction(async (tx) => {
    await setAuditContext(tx, { userId: i.userId });
    const [c] = await tx.select().from(S.cheque).where(and(eq(S.cheque.id, i.id), eq(S.cheque.companyId, i.companyId))).for("update");
    if (!c) throw new HttpError(404, "Cheque not found.");
    await tx.update(S.cheque).set({ followUp: i.response, nextFollowUpDate: nextDate }).where(eq(S.cheque.id, c.id));
    return { id: c.id };
  });
}

export async function chequeHistory(companyId: number, id: number) {
  return db.select({ status: S.chequeEvent.status, eventDate: S.chequeEvent.eventDate, note: S.chequeEvent.note })
    .from(S.chequeEvent).innerJoin(S.cheque, eq(S.cheque.id, S.chequeEvent.chequeId))
    .where(and(eq(S.cheque.id, id), eq(S.cheque.companyId, companyId), sql`${S.chequeEvent.note} not like 'Follow-up:%'`)).orderBy(asc(S.chequeEvent.id));
}
