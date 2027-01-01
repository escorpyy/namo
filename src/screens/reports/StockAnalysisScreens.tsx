import { useCallback, useEffect, useState, type MutableRefObject, type ReactNode } from "react";
import { Download } from "lucide-react";
import { stockApi, type StockLedgerRow } from "../../api";
import { DocHeader, groupIN } from "../../components/purchase/Bits";
import { adToBs } from "../../lib/nepaliDate";
import { adjustmentRows, movementAnalysis, periodDays, type Movement } from "../../lib/stockAnalysis";
import type { StatusInfo } from "../../types";
import { useScreenRefresh } from "../../shell/useScreenRefresh";

export type Props = {
  companyId: number; branchId: number | "all"; branchName: string; fyCode: string; fyStart: string; fyEnd: string;
  calendar: "BS" | "AD"; setStatus: (s: StatusInfo) => void; dirtyRef: MutableRefObject<boolean>;
};
type Cell = string | number;
const LABEL: Record<Movement, string> = { FAST: "Fast", NORMAL: "Normal", SLOW: "Slow", NON_MOVING: "Non-moving" };
const qty = (n: number) => groupIN(String(n));
const money = (n: number) => groupIN(n.toFixed(2));
const words = (s?: string | null) => (s ? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ") : "");
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

function useLedger(p: Props) {
  const today = new Date().toISOString().slice(0, 10);
  const [from, setFrom] = useState(p.fyStart || today);
  const [to, setTo] = useState(p.fyEnd && p.fyEnd < today ? p.fyEnd : today);
  const [data, setData] = useState<{ from: string; to: string; rows: StockLedgerRow[] } | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(() => {
    if (!isDate(from) || !isDate(to)) return setErr("Enter dates as YYYY-MM-DD.");
    setErr(""); setData(null);
    stockApi.ledger({ companyId: p.companyId, branchId: p.branchId, from, to, valued: true }).then(setData).catch((e: Error) => setErr(e.message));
  }, [p.companyId, p.branchId, from, to]);
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { p.dirtyRef.current = false; }, [p.dirtyRef]);
  const day = (d: string | null) => (!d ? "—" : p.calendar === "BS" ? adToBs(d) ?? d : d);
  return { from, to, setFrom, setTo, data, err, load, day };
}

export function Report({ p, l, title, file, filters, note, head, rows, total, left }: {
  p: Props; l: Pick<ReturnType<typeof useLedger>, "from" | "to" | "setFrom" | "setTo" | "err" | "load"> & { data: unknown }; title: string; file: string; filters: ReactNode; note: string;
  head: string[]; rows: { key: string; cells: Cell[]; open?: () => void }[]; total: Cell[]; left: number;
}) {
  useEffect(() => p.setStatus({ mode: "view", count: rows.length, shown: rows.length, message: l.err || (l.data ? "Ready" : "Loading…"), kind: l.err ? "err" : "info", hints: [note] }), [rows.length, l.err, l.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const exportCsv = () => {
    const text = [head, ...rows.map((r) => r.cells)].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["\ufeff" + text], { type: "text/csv;charset=utf-8" })), a = document.createElement("a");
    a.href = url; a.download = `${file}-${l.from}-${l.to}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const align = (i: number) => `px-3 py-2 ${i < left ? "text-left" : "text-right tabular-nums"}`;
  useScreenRefresh(l.load);
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <DocHeader title={title} branchName={p.branchName} fyCode={p.fyCode} />
      <div className="flex shrink-0 flex-wrap items-end gap-3 border-b border-slate-200 bg-slate-50 px-5 py-2.5 text-[12px] text-slate-600">
        {([["From", l.from, l.setFrom], ["To", l.to, l.setTo]] as const).map(([name, value, set]) => (
          <label key={name}>{name} (AD)<input value={value} onChange={(e) => set(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") l.load(); }} className="input ml-2 h-8 w-28 tabular-nums" /></label>
        ))}
        {filters}
        <button type="button" className="btn" disabled={!rows.length} onClick={exportCsv}><Download size={13} /> CSV</button>
        <span className="text-slate-500">{note}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-5 py-3">
        {l.err ? <p role="alert" className="text-rose-700">{l.err}</p> : !l.data ? <p className="text-slate-500">Loading…</p> : !rows.length ? <p className="text-slate-500">Nothing to show for this period.</p> : (
          <table className="rpt w-full min-w-[860px] border-collapse text-[13px]">
            <thead className="sticky top-0 bg-white"><tr>{head.map((h, i) => <th key={h} className={`${align(i)} text-[12px] font-semibold text-slate-600`}>{h}</th>)}</tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.key} tabIndex={r.open ? 0 : undefined} title={r.open ? "Double-click or Ctrl+Enter to open" : undefined} className="hover:bg-slate-50"
                onDoubleClick={r.open} onKeyDown={(e) => { if (e.key === "Enter" && e.ctrlKey) r.open?.(); }}>
                {r.cells.map((c, i) => <td key={i} className={align(i)}>{c}</td>)}
              </tr>
            ))}</tbody>
            <tfoot><tr className="font-semibold">{total.map((c, i) => <td key={i} className={align(i)}>{c}</td>)}</tr></tfoot>
          </table>
        )}
      </div>
    </section>
  );
}

export function SlowFastScreen(p: Props) {
  const l = useLedger(p);
  const [fast, setFast] = useState(30);
  const [slow, setSlow] = useState(90);
  const [only, setOnly] = useState<Movement | "">("");
  const all = l.data ? movementAnalysis(l.data.rows, periodDays(l.data.from, l.data.to), fast, slow) : [];
  const list = all.filter((r) => !only || r.movement === only).sort((a, b) => (a.coverDays ?? Infinity) - (b.coverDays ?? Infinity) || b.used - a.used);
  const days = (value: number, set: (n: number) => void, label: string) => (
    <label>{label}<input type="number" min={0} value={value} onChange={(e) => set(Number(e.target.value))} className="input ml-2 h-8 w-20" /></label>
  );
  return <Report p={p} l={l} title="Slow / Fast Moving Items" file="slow-fast-moving" left={3}
    note="Used = sales, issues and consumption, less returns. Cover = days the closing stock lasts at this period's rate."
    filters={<>
      {days(fast, setFast, "Fast up to (days)")}{days(slow, setSlow, "Slow above (days)")}
      <select value={only} onChange={(e) => setOnly(e.target.value as Movement | "")} aria-label="Movement" className="input h-8">
        <option value="">All items</option>{Object.entries(LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
    </>}
    head={["Product", "Group", "Class", "Used", "Closing", "Closing value", "Turnover", "Cover (days)", "Last used"]}
    rows={list.map((r) => ({ key: String(r.productId), cells: [`${r.product} (${r.code})`, r.group, LABEL[r.movement], `${qty(r.used)} ${r.unit}`, `${qty(r.closing)} ${r.unit}`, money(r.closingValue), r.turnover === null ? "—" : r.turnover.toFixed(2), r.coverDays ?? "—", l.day(r.lastUsed)] }))}
    total={["Total", "", "", "", "", money(list.reduce((a, r) => a + r.closingValue, 0)), "", "", ""]} />;
}

export function StockAdjustmentScreen(p: Props & { onOpenSource: (screen: string, docId: number) => void }) {
  const l = useLedger(p);
  const [reason, setReason] = useState("");
  const why = (r: StockLedgerRow) => (r.screen === "physical-stock" ? "Physical count" : words(r.reason));
  const all = adjustmentRows(l.data?.rows ?? []);
  const list = all.filter((r) => !reason || why(r) === reason);
  const sum = (sign: 1 | -1) => list.reduce((a, r) => a + (Number(r.value) * sign > 0 ? Number(r.value) : 0), 0);
  return <Report p={p} l={l} title="Stock Adjustment Report" file="stock-adjustment" left={6}
    note="Adjustments and physical counts. A reversed entry shows as two opposite lines."
    filters={<select value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Reason" className="input h-8">
      <option value="">All reasons</option>{[...new Set(all.map(why))].sort().map((x) => <option key={x}>{x}</option>)}
    </select>}
    head={["Date", "Entry no.", "Product", "Location", "Reason", "Remarks", "Qty in", "Qty out", "Value"]}
    rows={list.map((r) => {
      const n = Number(r.qty), { screen, docId } = r;
      return {
        key: r.key, open: screen && docId ? () => p.onOpenSource(screen, docId) : undefined,
        cells: [l.day(r.date), r.docNo, `${r.product} (${r.code})`, r.location ?? "—", why(r), r.remarks ?? "", n > 0 ? `${qty(n)} ${r.unit}` : "", n < 0 ? `${qty(-n)} ${r.unit}` : "", money(Number(r.value))],
      };
    })}
    total={["Total", "", "", "", "", "", "", `Gain ${money(sum(1))} · Loss ${money(-sum(-1))}`, money(sum(1) + sum(-1))]} />;
}
