import { Fragment, useState } from "react";
import { ledgerReportApi, type LedgerReportRow, type StatementEngineLineResult } from "../../api";

export type DrillContext = { companyId: number; branchId: number | "all"; fiscalYear: string; from: string; to: string };
const money = (v: string | number) => Number(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Under an opened statement line: its ledgers, and under a ledger its posted vouchers. */
export default function StatementLineLedgers({ row, drill, columns, indent }: { row: StatementEngineLineResult; drill: DrillContext; columns: number; indent: number }) {
  const [open, setOpen] = useState<number | null>(null);
  const [vouchers, setVouchers] = useState<{ rows: LedgerReportRow[]; total: number } | null>(null);
  const [error, setError] = useState("");
  const toggle = async (id: number) => {
    setError(""); setVouchers(null);
    if (open === id) { setOpen(null); return; }
    setOpen(id);
    try {
      const result = await ledgerReportApi.get({ ...drill, ledgerIds: String(id), pageSize: 200 });
      // A slower answer for a ledger opened earlier must not show under the one open now.
      setOpen((now) => { if (now === id) setVouchers(result); return now; });
    } catch (e) { setError((e as Error).message); }
  };
  return <>{row.ledgers.map((ledger) => <Fragment key={ledger.id}>
    <tr className="border-t bg-blue-50/60 text-[11px]">
      <td className="px-3 py-1" style={{ paddingLeft: indent + 20 }}><button type="button" className="text-left text-blue-800 underline" aria-expanded={open === ledger.id} onClick={() => void toggle(ledger.id)}>{ledger.name}<span className="ml-2 text-[10px] text-slate-500">{ledger.code}</span></button></td>
      <td className="px-3 py-1 text-right tabular-nums">{money(ledger.amount)}</td>{Array.from({ length: columns - 2 }, (_, i) => <td key={i} />)}
    </tr>
    {open === ledger.id && <tr className="bg-white text-[11px]"><td colSpan={columns} className="py-1" style={{ paddingLeft: indent + 40 }}>
      {error ? <span className="text-rose-700">{error}</span> : !vouchers ? "Loading vouchers…" : !vouchers.rows.length ? "No posted vouchers in this period (the amount is an opening or calculated balance)." : <table className="w-full"><tbody>
        {vouchers.rows.map((v) => <tr key={`${v.kind}${v.lineId}`} className="border-t"><td className="py-0.5 pr-2">{String(v.d).slice(0, 10)}</td><td className="pr-2">{v.voucherNumber}</td><td className="pr-2 text-slate-500">{v.narration ?? v.remarks ?? v.voucherLabel}</td><td className="pr-2 text-right tabular-nums">{Number(v.debit) ? `Dr ${money(v.debit)}` : `Cr ${money(v.credit)}`}</td></tr>)}
        {vouchers.total > vouchers.rows.length && <tr><td colSpan={4}>Showing {vouchers.rows.length} of {vouchers.total}. Open the Ledger Report for the rest.</td></tr>}
      </tbody></table>}
    </td></tr>}
  </Fragment>)}</>;
}
