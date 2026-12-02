import { and, eq, sql } from "drizzle-orm";
import { db } from "../db";
import { setAuditContext } from "../db/audit";
import * as S from "../db/schema";
import { HttpError } from "../routes/_util";
import { assertBranch, parseDate } from "./purchase/common";

export type ReconciliationSource = "JOURNAL" | "CASH_BANK";
export type ReconciliationItem = { sourceType: ReconciliationSource; sourceLineId: number };
export type ReconciliationScope = {
  companyId: number;
  branchId: number;
  fiscalYear: string;
  generalLedgerId: number;
  statementDate: string;
};

const isoDate = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

async function scopeRows(execer: typeof db, input: Omit<ReconciliationScope, "generalLedgerId"> & { generalLedgerId?: number }) {
  await assertBranch(execer as any, input.companyId, input.branchId);
  const [fy] = await execer.select().from(S.fiscalYear).where(and(eq(S.fiscalYear.companyId, input.companyId), eq(S.fiscalYear.code, input.fiscalYear))).limit(1);
  if (!fy) throw new HttpError(404, "Fiscal year not found in this company.", "fiscalYear");
  const date = parseDate(input.statementDate, "statementDate");
  if (date < fy.startDate || date > fy.endDate) throw new HttpError(400, `Statement date must be inside fiscal year ${fy.code}.`, "statementDate");
  if (input.generalLedgerId !== undefined) {
    const [gl] = await execer.select().from(S.generalLedger).where(and(
      eq(S.generalLedger.id, input.generalLedgerId), eq(S.generalLedger.companyId, input.companyId),
      eq(S.generalLedger.isCashOrBank, true), eq(S.generalLedger.postsToCashBook, false), eq(S.generalLedger.isActive, true),
    )).limit(1);
    if (!gl) throw new HttpError(404, "Active bank ledger not found in this company.", "generalLedgerId");
  }
  return { fy, date };
}

export async function getBankReconciliation(input: Omit<ReconciliationScope, "generalLedgerId"> & { generalLedgerId?: number }) {
  const date = parseDate(input.statementDate, "statementDate").toISOString().slice(0, 10);
  return db.transaction(async (tx) => {
    const { fy } = await scopeRows(tx as any, input);
    const ledgers = await tx.execute(sql`
      SELECT id, code, name FROM "GeneralLedger"
       WHERE "companyId" = ${input.companyId} AND "isCashOrBank" = true
         AND "postsToCashBook" = false AND "isActive" = true
       ORDER BY code, name` ) as any[];
    if (input.generalLedgerId === undefined) return {
      ledgers, previous: null, beginningBalance: "0.000000", bookBalance: "0.000000", currentStatement: null, transactions: [],
    };
    const [current] = await tx.execute(sql`
      SELECT id, "statementEndingBalance"::text AS "statementEndingBalance", status
        FROM "BankReconciliation"
       WHERE "companyId" = ${input.companyId} AND "branchId" = ${input.branchId}
         AND "fiscalYearId" = ${fy.id} AND "generalLedgerId" = ${input.generalLedgerId}
         AND "statementDate" = ${date}::date
       LIMIT 1`) as any[];
    const [previous] = await tx.execute(sql`
      SELECT "statementDate"::text AS "statementDate", "statementEndingBalance"::text AS "statementBalance"
        FROM "BankReconciliation"
       WHERE "companyId" = ${input.companyId} AND "branchId" = ${input.branchId}
         AND "fiscalYearId" = ${fy.id} AND "generalLedgerId" = ${input.generalLedgerId}
         AND status = 'RECONCILED' AND "statementDate" < ${date}::date
       ORDER BY "statementDate" DESC LIMIT 1`) as any[];
    const currentId = current?.id ?? null;
    const [balance] = await tx.execute(sql`
      WITH opening AS (
        SELECT COALESCE(SUM("debit" - "credit"), 0) AS net FROM "OpeningBalance"
         WHERE "companyId" = ${input.companyId} AND "branchId" = ${input.branchId}
           AND "fiscalYearId" = ${fy.id} AND "generalLedgerId" = ${input.generalLedgerId}
      ), movements AS (
        SELECT l."debit", l."credit" FROM "JournalVoucherLine" l
          JOIN "JournalVoucher" v ON v.id = l."journalVoucherId"
         WHERE v."companyId" = ${input.companyId} AND v."branchId" = ${input.branchId}
           AND v."fiscalYear" = ${input.fiscalYear} AND v."isPosted" = true
           AND v."voucherDate" <= ${date}::date AND l."generalLedgerId" = ${input.generalLedgerId}
        UNION ALL
        SELECT l."debit", l."credit" FROM "CashBankVoucherLine" l
          JOIN "CashBankVoucher" v ON v.id = l."cashBankVoucherId"
         WHERE v."companyId" = ${input.companyId} AND v."branchId" = ${input.branchId}
           AND v."fiscalYear" = ${input.fiscalYear} AND v."isPosted" = true
           AND v."voucherDate" <= ${date}::date AND l."generalLedgerId" = ${input.generalLedgerId}
      )
      SELECT (opening.net + COALESCE((SELECT SUM(debit - credit) FROM movements), 0))::text AS "bookBalance",
             COALESCE((SELECT "statementEndingBalance" FROM "BankReconciliation"
                WHERE "companyId" = ${input.companyId} AND "branchId" = ${input.branchId}
                  AND "fiscalYearId" = ${fy.id} AND "generalLedgerId" = ${input.generalLedgerId}
                  AND status = 'RECONCILED' AND "statementDate" < ${date}::date
                ORDER BY "statementDate" DESC LIMIT 1), opening.net)::text AS "beginningBalance"
        FROM opening`) as any[];
    const transactions = await tx.execute(sql`
      WITH prior AS (
        SELECT max("statementDate") AS d FROM "BankReconciliation"
         WHERE "companyId" = ${input.companyId} AND "branchId" = ${input.branchId}
           AND "fiscalYearId" = ${fy.id} AND "generalLedgerId" = ${input.generalLedgerId}
           AND status = 'RECONCILED' AND "statementDate" < ${date}::date
      ), candidates AS (
        SELECT 'JOURNAL'::text AS "sourceType", l.id AS "sourceLineId", v."voucherDate" AS date,
          v."voucherNumber", 'Journal Voucher'::text AS "sourceLabel",
          COALESCE(l.narration, v.remarks, '') AS memo, l.debit::text AS debit, l.credit::text AS credit,
          EXISTS (SELECT 1 FROM "BankReconciliationMatch" m WHERE m."bankReconciliationId" = ${currentId ?? -1}
            AND m."sourceType" = 'JOURNAL' AND m."sourceLineId" = l.id) AS selected
          FROM "JournalVoucherLine" l JOIN "JournalVoucher" v ON v.id = l."journalVoucherId"
          CROSS JOIN prior p
         WHERE v."companyId" = ${input.companyId} AND v."branchId" = ${input.branchId}
           AND v."fiscalYear" = ${input.fiscalYear} AND v."isPosted" = true
           AND v."voucherDate" <= ${date}::date AND l."generalLedgerId" = ${input.generalLedgerId}
           AND ((p.d IS NULL OR v."voucherDate" > p.d) OR EXISTS (
             SELECT 1 FROM "BankReconciliationMatch" m WHERE m."bankReconciliationId" = ${currentId ?? -1}
               AND m."sourceType" = 'JOURNAL' AND m."sourceLineId" = l.id))
        UNION ALL
        SELECT 'CASH_BANK'::text, l.id, v."voucherDate", v."voucherNumber", 'Cash/Bank Voucher'::text,
          COALESCE(l.narration, v.remarks, ''), l.debit::text, l.credit::text,
          EXISTS (SELECT 1 FROM "BankReconciliationMatch" m WHERE m."bankReconciliationId" = ${currentId ?? -1}
            AND m."sourceType" = 'CASH_BANK' AND m."sourceLineId" = l.id)
          FROM "CashBankVoucherLine" l JOIN "CashBankVoucher" v ON v.id = l."cashBankVoucherId"
          CROSS JOIN prior p
         WHERE v."companyId" = ${input.companyId} AND v."branchId" = ${input.branchId}
           AND v."fiscalYear" = ${input.fiscalYear} AND v."isPosted" = true
           AND v."voucherDate" <= ${date}::date AND l."generalLedgerId" = ${input.generalLedgerId}
           AND ((p.d IS NULL OR v."voucherDate" > p.d) OR EXISTS (
             SELECT 1 FROM "BankReconciliationMatch" m WHERE m."bankReconciliationId" = ${currentId ?? -1}
               AND m."sourceType" = 'CASH_BANK' AND m."sourceLineId" = l.id))
      )
      SELECT "sourceType", "sourceLineId", date::text AS date, "voucherNumber", "sourceLabel", memo, debit, credit, selected
        FROM candidates ORDER BY date, "voucherNumber", "sourceType", "sourceLineId"`) as any[];

    return {
      ledgers,
      previous: previous ? { statementDate: isoDate(previous.statementDate), statementBalance: previous.statementBalance } : null,
      beginningBalance: balance?.beginningBalance ?? "0.000000",
      bookBalance: balance?.bookBalance ?? "0.000000",
      currentStatement: current ? { id: current.id, statementEndingBalance: current.statementEndingBalance, status: current.status } : null,
      transactions: transactions.map((r: any) => ({ ...r, date: isoDate(r.date), sourceLineId: Number(r.sourceLineId) })),
    };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

function checkedMoney(value: unknown): string {
  if (typeof value !== "string" && typeof value !== "number") throw new HttpError(400, "statementEndingBalance must be a decimal amount.", "statementEndingBalance");
  const text = String(value).trim();
  const match = /^(-?)(\d{1,12})(?:\.(\d+))?$/.exec(text);
  if (!match || (match[3] ?? "").length > 6) throw new HttpError(400, "statementEndingBalance must have at most 12 integer digits and 6 decimal places.", "statementEndingBalance");
  return text;
}

async function eligibleSourceRows(tx: any, input: ReconciliationScope, fiscalYearId: number, items: ReconciliationItem[], previousDate: string | null) {
  const eligible = new Map<string, any>();
  const jIds = items.filter((i) => i.sourceType === "JOURNAL").map((i) => i.sourceLineId);
  const cIds = items.filter((i) => i.sourceType === "CASH_BANK").map((i) => i.sourceLineId);
  if (jIds.length) {
    const rows = await tx.execute(sql`
      SELECT l.id AS "sourceLineId", l.debit::text AS debit, l.credit::text AS credit
        FROM "JournalVoucherLine" l JOIN "JournalVoucher" v ON v.id = l."journalVoucherId"
       WHERE l.id IN (${sql.join(jIds.map((id) => sql`${id}`), sql`, `)}) AND l."generalLedgerId" = ${input.generalLedgerId}
         AND v."companyId" = ${input.companyId} AND v."branchId" = ${input.branchId}
         AND v."fiscalYear" = ${input.fiscalYear} AND v."isPosted" = true
         AND v."voucherDate" <= ${input.statementDate}::date
         AND (${previousDate === null ? sql`true` : sql`v."voucherDate" > ${previousDate}::date`})
       ORDER BY l.id FOR SHARE OF l, v`) as any[];
    for (const r of rows) eligible.set(`JOURNAL:${r.sourceLineId}`, r);
  }
  if (cIds.length) {
    const rows = await tx.execute(sql`
      SELECT l.id AS "sourceLineId", l.debit::text AS debit, l.credit::text AS credit
        FROM "CashBankVoucherLine" l JOIN "CashBankVoucher" v ON v.id = l."cashBankVoucherId"
       WHERE l.id IN (${sql.join(cIds.map((id) => sql`${id}`), sql`, `)}) AND l."generalLedgerId" = ${input.generalLedgerId}
         AND v."companyId" = ${input.companyId} AND v."branchId" = ${input.branchId}
         AND v."fiscalYear" = ${input.fiscalYear} AND v."isPosted" = true
         AND v."voucherDate" <= ${input.statementDate}::date
         AND (${previousDate === null ? sql`true` : sql`v."voucherDate" > ${previousDate}::date`})
       ORDER BY l.id FOR SHARE OF l, v`) as any[];
    for (const r of rows) eligible.set(`CASH_BANK:${r.sourceLineId}`, r);
  }
  if (eligible.size !== items.length) {
    const missing = items.find((item) => !eligible.has(`${item.sourceType}:${item.sourceLineId}`));
    throw new HttpError(400, `Selected ${missing?.sourceType === "JOURNAL" ? "journal" : "cash/bank"} line is not a posted transaction for this bank ledger and reconciliation period.`, "items");
  }
  return eligible;
}

export async function saveBankReconciliation(input: ReconciliationScope & {
  statementEndingBalance: string;
  userId: number | null;
  items: ReconciliationItem[];
}) {
  const ending = checkedMoney(input.statementEndingBalance);
  return db.transaction(async (tx) => {
    await setAuditContext(tx, { userId: input.userId });
    const { fy } = await scopeRows(tx as any, input);
    // Serialize sessions for one ledger scope. The unique index remains the final race-safe guard.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`bank-reconciliation:${input.companyId}:${input.branchId}:${fy.id}:${input.generalLedgerId}`}))`);
    const [otherDraft] = await tx.execute(sql`
      SELECT "statementDate"::text AS date FROM "BankReconciliation" WHERE "companyId" = ${input.companyId} AND "branchId" = ${input.branchId}
        AND "fiscalYearId" = ${fy.id} AND "generalLedgerId" = ${input.generalLedgerId}
        AND status = 'IN_PROGRESS' AND "statementDate" <> ${input.statementDate}::date LIMIT 1`) as any[];
    if (otherDraft) throw new HttpError(409, `Finish the in-progress statement dated ${isoDate(otherDraft.date)} before starting another.`, "statementDate");
    const [later] = await tx.execute(sql`
      SELECT id FROM "BankReconciliation" WHERE "companyId" = ${input.companyId} AND "branchId" = ${input.branchId}
        AND "fiscalYearId" = ${fy.id} AND "generalLedgerId" = ${input.generalLedgerId}
        AND "statementDate" > ${input.statementDate}::date LIMIT 1`) as any[];
    if (later) throw new HttpError(409, "A later statement already exists; edit the statement sequence from oldest to newest.", "statementDate");
    const [previous] = await tx.execute(sql`
      SELECT "statementDate"::text AS date, "statementEndingBalance"::text AS balance
        FROM "BankReconciliation" WHERE "companyId" = ${input.companyId} AND "branchId" = ${input.branchId}
          AND "fiscalYearId" = ${fy.id} AND "generalLedgerId" = ${input.generalLedgerId}
          AND status = 'RECONCILED' AND "statementDate" < ${input.statementDate}::date
        ORDER BY "statementDate" DESC LIMIT 1`) as any[];
    const previousDate = previous ? isoDate(previous.date) : null;
    const [session] = await tx.select().from(S.bankReconciliation).where(and(
      eq(S.bankReconciliation.companyId, input.companyId), eq(S.bankReconciliation.branchId, input.branchId),
      eq(S.bankReconciliation.fiscalYearId, fy.id), eq(S.bankReconciliation.generalLedgerId, input.generalLedgerId),
      eq(S.bankReconciliation.statementDate, parseDate(input.statementDate, "statementDate")),
    )).limit(1).for("update");
    const opening = await tx.execute(sql`
      SELECT COALESCE(SUM("debit" - "credit"), 0)::text AS balance FROM "OpeningBalance"
       WHERE "companyId" = ${input.companyId} AND "branchId" = ${input.branchId}
         AND "fiscalYearId" = ${fy.id} AND "generalLedgerId" = ${input.generalLedgerId}`) as any[];
    const beginning = previous?.balance ?? opening[0]?.balance ?? "0";
    const bySource = await eligibleSourceRows(tx, input, fy.id, input.items, previousDate);
    const ids = input.items.map((i) => bySource.get(`${i.sourceType}:${i.sourceLineId}`));
    const [computed] = await tx.execute(sql`
      SELECT ${beginning}::numeric(18,6)::text AS "beginningBalance",
             ${ending}::numeric(18,6)::text AS "statementEndingBalance",
             (${beginning}::numeric + COALESCE(SUM(x.debit::numeric - x.credit::numeric), 0))::numeric(18,6)::text AS "adjustedBalance",
             (${ending}::numeric - (${beginning}::numeric + COALESCE(SUM(x.debit::numeric - x.credit::numeric), 0)))::numeric(18,6)::text AS difference
        FROM jsonb_to_recordset(${JSON.stringify(ids)}::jsonb) AS x(debit numeric, credit numeric)`) as any[];
    const status = computed.difference === "0.000000" ? "RECONCILED" : "IN_PROGRESS";
    const values = {
      beginningBalance: beginning,
      adjustedBalance: computed.adjustedBalance,
      statementEndingBalance: ending,
      difference: computed.difference,
      status,
      updatedBy: input.userId,
      updatedAt: new Date(),
    };
    let id: number;
    if (session) {
      id = session.id;
      await tx.update(S.bankReconciliation).set(values).where(eq(S.bankReconciliation.id, id));
    } else {
      const [created] = await tx.insert(S.bankReconciliation).values({
        companyId: input.companyId, branchId: input.branchId, fiscalYearId: fy.id, fiscalYear: fy.code,
        generalLedgerId: input.generalLedgerId, statementDate: parseDate(input.statementDate, "statementDate"),
        ...values, createdBy: input.userId,
      }).returning({ id: S.bankReconciliation.id });
      id = created.id;
    }
    await tx.delete(S.bankReconciliationMatch).where(eq(S.bankReconciliationMatch.bankReconciliationId, id));
    const orderedItems = [...input.items].sort((a, b) => a.sourceType.localeCompare(b.sourceType) || a.sourceLineId - b.sourceLineId);
    if (orderedItems.length) await tx.insert(S.bankReconciliationMatch).values(orderedItems.map((item) => ({
      bankReconciliationId: id, sourceType: item.sourceType, sourceLineId: item.sourceLineId,
    })));
    return {
      id, status, beginningBalance: computed.beginningBalance, adjustedBalance: computed.adjustedBalance,
      statementEndingBalance: computed.statementEndingBalance, difference: computed.difference,
    };
  });
}
