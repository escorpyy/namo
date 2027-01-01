import { sql, type SQL } from "drizzle-orm";
import { db } from "../db";
import type { DayBookResult, DayBookStatus, VoucherType } from "../../shared/dayBook";
import { voucherSourceSql } from "./voucherSource";

// DAY BOOK: every voucher of a period, one line each, with its type. Read-only.
export type DayBookFilter = {
  companyId: number; branchIds: number[]; fiscalYear: string; from: string; to: string;
  type?: VoucherType; status: DayBookStatus; search?: string; page: number; pageSize: number;
};

export async function dayBook(f: DayBookFilter): Promise<DayBookResult> {
  const scope = sql`v."companyId" = ${f.companyId} and v."branchId" in (${sql.join(f.branchIds.map((id) => sql`${id}`), sql`, `)}) and v."fiscalYear" = ${f.fiscalYear}
    and v."voucherDate" between ${f.from}::date and ${f.to}::date`;
  const filters: SQL[] = [sql`true`];
  if (f.status !== "ALL") filters.push(sql`x.posted = ${f.status === "POSTED"}`);
  if (f.search) {
    const s = `%${f.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    filters.push(sql`(x."voucherNumber" ilike ${s} or x."sourceLabel" ilike ${s} or coalesce(x.remarks, '') ilike ${s})`);
  }
  const cte = sql`with raw as (
      select coalesce(src.type, 'JOURNAL') as type, v.id as "voucherId", v."voucherDate" as d, v."voucherNumber",
        coalesce(src.label, 'Journal voucher ' || v."voucherNumber") as "sourceLabel", v.remarks,
        coalesce((select sum(l.debit) from "JournalVoucherLine" l where l."journalVoucherId" = v.id), 0) as amount,
        v."isPosted" as posted, (v."reversalOfId" is not null) as "isReversal",
        exists (select 1 from "JournalVoucher" r where r."reversalOfId" = v.id and r."isPosted") as "isReversed",
        coalesce(src.screen, 'journal') as screen, coalesce(src."docId", v.id) as "docId"
      from "JournalVoucher" v
      left join lateral (select * from ${voucherSourceSql(sql.raw("v.id"))} owner limit 1) src on true
      where ${scope}
      union all
      select 'CASH_BANK', v.id, v."voucherDate", v."voucherNumber", 'Cash / bank voucher ' || v."voucherNumber", v.remarks,
        coalesce((select sum(l.debit) from "CashBankVoucherLine" l where l."cashBankVoucherId" = v.id), 0),
        v."isPosted", (v."reversalOfId" is not null),
        exists (select 1 from "CashBankVoucher" r where r."reversalOfId" = v.id and r."isPosted"),
        'cash-bank', v.id
      from "CashBankVoucher" v
      where ${scope}
    ), matched as (select * from raw x where ${sql.join(filters, sql` and `)})`;
  const ofType = f.type ? sql`where type = ${f.type}` : sql``;

  return db.transaction(async (tx) => {
    const types = await tx.execute(sql`${cte} select type, count(*)::int as count, sum(amount)::numeric(18,2)::text as amount from matched group by type`) as any[];
    const [sum] = await tx.execute(sql`${cte} select count(*)::int as total, coalesce(sum(amount), 0)::numeric(18,2)::text as amount from matched ${ofType}`) as any[];
    const rows = await tx.execute(sql`${cte}
      select type, "voucherId", d::date::text as date, "voucherNumber", "sourceLabel", remarks, amount::numeric(18,2)::text as amount,
        posted, "isReversal", "isReversed", screen, "docId"
      from matched ${ofType} order by d, type, "voucherNumber", "voucherId" limit ${f.pageSize} offset ${(f.page - 1) * f.pageSize}`) as any[];
    return { rows: [...rows], types: [...types], total: sum.total, amount: sum.amount, page: f.page, pageSize: f.pageSize } as DayBookResult;
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
