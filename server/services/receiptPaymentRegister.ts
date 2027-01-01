import { sql, type SQL } from "drizzle-orm";
import { db } from "../db";

export type ReceiptPaymentKind = "RECEIPT" | "PAYMENT" | "BOTH";
export type ReceiptPaymentStatus = "DRAFT" | "POSTED" | "REVERSED" | "ALL";

export type ReceiptPaymentRegisterFilter = {
  companyId: number;
  branchId?: number | number[];
  fiscalYear?: string;
  from?: string;
  to?: string;
  kind?: ReceiptPaymentKind;
  status?: ReceiptPaymentStatus;
  cashBankLedgerId?: number;
  generalLedgerId?: number;
  subLedgerId?: number;
  instrumentType?: string;
  search?: string;
  limit?: number;
  offset?: number;
};

/**
 * Voucher-level Receipt / Payment Register.
 * The cash/bank voucher stores receipt amounts as credits on counterpart lines and
 * payment amounts as debits. The register keeps one row per voucher, while the
 * source voucher remains the drill-down for multi-line allocations.
 */
export async function receiptPaymentRegister(f: ReceiptPaymentRegisterFilter) {
  const limit = Math.min(Math.max(f.limit ?? 100, 1), 500);
  const offset = Math.max(f.offset ?? 0, 0);
  const where: SQL[] = [sql`v."companyId" = ${f.companyId}`];
  if (f.branchId) where.push(sql`v."branchId" in (${sql.join([f.branchId].flat().map((b) => sql`${b}`), sql`, `)})`);
  if (f.fiscalYear) where.push(sql`v."fiscalYear" = ${f.fiscalYear}`);
  if (f.from) where.push(sql`v."voucherDate" >= ${f.from}::date`);
  if (f.to) where.push(sql`v."voucherDate" <= ${f.to}::date`);
  if (f.cashBankLedgerId) where.push(sql`v."cashBankLedgerId" = ${f.cashBankLedgerId}`);
  if (f.generalLedgerId) where.push(sql`exists (select 1 from "CashBankVoucherLine" fl where fl."cashBankVoucherId" = v.id and not fl."isCashBankLine" and fl."generalLedgerId" = ${f.generalLedgerId})`);
  if (f.subLedgerId) where.push(sql`exists (select 1 from "CashBankVoucherLine" fl where fl."cashBankVoucherId" = v.id and not fl."isCashBankLine" and fl."subLedgerId" = ${f.subLedgerId})`);
  if (f.instrumentType) where.push(sql`exists (select 1 from "CashBankVoucherLine" fl where fl."cashBankVoucherId" = v.id and fl."isCashBankLine" and fl."instrumentType" = ${f.instrumentType})`);
  if (f.status === "DRAFT") where.push(sql`not v."isPosted"`);
  else if (f.status === "POSTED") where.push(sql`v."isPosted" and not exists (select 1 from "CashBankVoucher" rv where rv."reversalOfId" = v.id and rv."isPosted")`);
  else if (f.status === "REVERSED") where.push(sql`v."isPosted" and exists (select 1 from "CashBankVoucher" rv where rv."reversalOfId" = v.id and rv."isPosted")`);
  if (f.search?.trim()) {
    const like = `%${f.search.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push(sql`(
      v."voucherNumber" ilike ${like} or coalesce(v."payeeReference", '') ilike ${like} or coalesce(v."remarks", '') ilike ${like}
      or coalesce(bank.code, '') ilike ${like} or coalesce(bank.name, '') ilike ${like}
      or exists (select 1 from "CashBankVoucherLine" sl join "GeneralLedger" sg on sg.id = sl."generalLedgerId" where sl."cashBankVoucherId" = v.id and not sl."isCashBankLine" and (sg.code ilike ${like} or sg.name ilike ${like} or coalesce(sl."narration", '') ilike ${like}))
    )`);
  }

  const kind = f.kind ?? "BOTH";
  const kindFilter = kind === "RECEIPT" ? sql`where x."receiptAmount" <> 0` : kind === "PAYMENT" ? sql`where x."paymentAmount" <> 0` : sql``;
  const cte = sql`
    with x as (
      select v.id, v."branchId", v."voucherNumber", to_char(v."voucherDate", 'YYYY-MM-DD') as "voucherDate", v."fiscalYear",
             v."isPosted", v."reversalOfId", v."payeeReference", v."remarks", v."cashBankLedgerId",
             bank.code as "cashBankLedgerCode", bank.name as "cashBankLedgerName",
             coalesce((select sum(l."credit") from "CashBankVoucherLine" l where l."cashBankVoucherId" = v.id and not l."isCashBankLine"), 0)::text as "receiptAmount",
             coalesce((select sum(l."debit") from "CashBankVoucherLine" l where l."cashBankVoucherId" = v.id and not l."isCashBankLine"), 0)::text as "paymentAmount",
             coalesce((select string_agg(concat_ws(' — ', sg.code, sg.name, nullif(concat_ws(' — ', ss.code, ss.name), '')), ', ' order by l."lineNumber")
                         from "CashBankVoucherLine" l join "GeneralLedger" sg on sg.id = l."generalLedgerId"
                         left join "SubLedger" ss on ss.id = l."subLedgerId"
                        where l."cashBankVoucherId" = v.id and not l."isCashBankLine"), '') as particulars,
             (select max(l."instrumentType") from "CashBankVoucherLine" l where l."cashBankVoucherId" = v.id and l."isCashBankLine") as "instrumentType",
             (select max(l."chequeNumber") from "CashBankVoucherLine" l where l."cashBankVoucherId" = v.id and l."isCashBankLine") as "chequeNumber",
             to_char((select max(l."chequeDate") from "CashBankVoucherLine" l where l."cashBankVoucherId" = v.id and l."isCashBankLine"), 'YYYY-MM-DD') as "chequeDate",
             exists (select 1 from "CashBankVoucher" rv where rv."reversalOfId" = v.id and rv."isPosted") as "isReversed",
             exists (select 1 from "CashBankVoucher" rv where rv."reversalOfId" = v.id and rv."isPosted") as "hasReversal"
        from "CashBankVoucher" v
        left join "GeneralLedger" bank on bank.id = v."cashBankLedgerId"
       where ${sql.join(where, sql` and `)}
    )
    select x.*, count(*) over()::int as "totalCount",
           coalesce(sum(x."receiptAmount"::numeric) over(), 0)::text as "receiptTotal",
           coalesce(sum(x."paymentAmount"::numeric) over(), 0)::text as "paymentTotal"
      from x ${kindFilter}
     order by x."voucherDate" desc, x.id desc
     limit ${limit} offset ${offset}`;

  const rows = (await db.execute(cte)) as any[];
  const first = rows[0];
  return {
    total: Number(first?.totalCount ?? 0),
    summary: { receipts: String(first?.receiptTotal ?? "0.00"), payments: String(first?.paymentTotal ?? "0.00") },
    rows: rows.map((r) => ({
      id: Number(r.id), branchId: Number(r.branchId), voucherNumber: String(r.voucherNumber), voucherDate: String(r.voucherDate), fiscalYear: String(r.fiscalYear),
      status: !r.isPosted ? "DRAFT" : r.isReversed ? "REVERSED" : "POSTED",
      isReversal: !!r.reversalOfId, reversalOfId: r.reversalOfId == null ? null : Number(r.reversalOfId),
      cashBankLedgerId: r.cashBankLedgerId == null ? null : Number(r.cashBankLedgerId), cashBankLedgerCode: r.cashBankLedgerCode ?? "", cashBankLedgerName: r.cashBankLedgerName ?? "",
      particulars: r.particulars || "—", payeeReference: r.payeeReference ?? "", remarks: r.remarks ?? "",
      instrumentType: r.instrumentType ?? null, chequeNumber: r.chequeNumber ?? null, chequeDate: r.chequeDate ?? null,
      receiptAmount: String(r.receiptAmount ?? "0.00"), paymentAmount: String(r.paymentAmount ?? "0.00"),
    })),
  };
}
