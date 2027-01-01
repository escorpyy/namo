import { Fragment, useCallback, useEffect, useState } from "react";
import { Download, LogOut, Pencil, Plus, Trash2 } from "lucide-react";
import { assetApi, type AssetLookups, type AssetRow, type DepreciationRunRow } from "../../api";
import { DateInput } from "../../components/DateInput";
import { DocHeader } from "../../components/purchase/Bits";
import { fmtMinor, minor, todayLocal } from "../../lib/ledgerReportLayout";
import { adToBs } from "../../lib/nepaliDate";
import { absorbedThirds, FY_MONTHS, fyLabel, fyMonth, parseBs, POOL_LABEL, POOL_RATE, POOLS, type Pool } from "../../../shared/depreciation";
import type { StatusInfo } from "../../types";
import { useScreenRefresh } from "../../shell/useScreenRefresh";
import { AssetDialog } from "./AssetDialog";
import { FormDialog, download, fyFrom, input, money, num, td, th, total } from "./common";

type Props = {
  companyId: number; branchId: number | "all"; userId: number; calendar: "BS" | "AD"; setStatus: (s: StatusInfo) => void;
  branchName: string; fyCode: string; fyStart: string; fyEnd: string;
};
type Popup = { kind: "asset"; row: AssetRow | null; billLine?: number } | { kind: "dispose"; row: AssetRow } | { kind: "post" } | null;

const blockTitle = (pool: Pool) => POOL_LABEL[pool].replace(/^\w:\s*/, "").replace(/ \([^)]*\)$/, "");

export default function FixedAssetScreen(p: Props) {
  const fy = fyFrom(p.fyStart);
  const today = todayLocal(), inYear = today >= p.fyStart.slice(0, 10) && today <= p.fyEnd.slice(0, 10);
  const [month, setMonth] = useState(() => (inYear ? fyMonth(parseBs(adToBs(today)!)) : 12));
  const [data, setData] = useState<{ rows: AssetRow[]; runs: DepreciationRunRow[] }>({ rows: [], runs: [] });
  const [lookups, setLookups] = useState<AssetLookups>({ ledgers: [], products: [], billLines: [] });
  const [popup, setPopup] = useState<Popup>(null);
  const [search, setSearch] = useState(""), [notice, setNotice] = useState(""), [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const [list, looks] = await Promise.all([assetApi.list({ companyId: p.companyId, branchId: p.branchId, fy, month }), assetApi.lookups(p.companyId)]);
      setData(list); setLookups(looks); setError("");
    } catch (e) { setError((e as Error).message); }
  }, [p.companyId, p.branchId, fy, month]);
  useEffect(() => { void load(); }, [load]);
  useScreenRefresh(load);

  const rows = data.rows.filter((r) => `${r.code} ${r.name}`.toLowerCase().includes(search.trim().toLowerCase()));
  const pending = lookups.billLines.filter((l) => l.branchId === p.branchId);
  const due = total(data.rows.map((r) => r.due));
  useEffect(() => { p.setStatus({ mode: "new", count: data.rows.length, shown: data.rows.length, kind: "info", message: "Fixed assets" }); }, [data.rows.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (!popup && p.branchId !== "all" && (e.key === "F3" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "n"))) { e.preventDefault(); setPopup({ kind: "asset", row: null }); } };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [popup, p.branchId]);

  const done = (message: string) => { setPopup(null); setNotice(message); void load(); };
  const act = async (work: () => Promise<string>) => { try { setError(""); done(await work()); } catch (e) { setError((e as Error).message); } };
  const date = (ad: string) => (p.calendar === "BS" ? adToBs(ad) ?? ad : ad).replace(/-/g, ".");
  const life = (r: AssetRow) => (r.method === "STRAIGHT_LINE" ? `SLM ${(r.lifeMonths ?? 0) / 12} yrs` : `WDV ${Number(r.ratePercent)}%`);
  const sum = (k: "cost" | "openingAccumulated" | "yearDepreciation" | "closingValue" | "posted" | "due") => total(rows.map((r) => r[k]));
  const openingValue = (r: AssetRow) => total([r.cost, `-${r.openingAccumulated}`]);
  const taxThirds = (r: AssetRow): 1 | 2 | 3 | null => {
    if (r.pool === "E" || r.acquiredDate < p.fyStart.slice(0, 10) || r.acquiredDate > p.fyEnd.slice(0, 10)) return null;
    const bs = adToBs(r.acquiredDate);
    return bs ? absorbedThirds(parseBs(bs)) : null;
  };
  const taxAddition = (r: AssetRow) => {
    const thirds = taxThirds(r);
    if (!thirds) return "0";
    const value = minor(r.cost) * BigInt(thirds);
    return fmtMinor((value * 2n + 3n) / 6n);
  };
  const additionLabel = (r: AssetRow) => {
    const thirds = taxThirds(r);
    return thirds ? `${thirds}/3` : "—";
  };
  const blockRows = (pool: Pool) => rows.filter((r) => r.pool === pool);
  const blockSum = (items: AssetRow[], key: "cost" | "yearDepreciation" | "posted" | "due") => total(items.map((r) => r[key]));
  const blockOpening = (items: AssetRow[]) => total(items.map(openingValue));
  const blockAdditions = (items: AssetRow[]) => total(items.map(taxAddition));
  const blockDisposals = (items: AssetRow[]) => total(items.map((r) => r.disposedDate ? r.proceeds : "0"));
  const exportRows = () => download(`fixed-assets-${fy}.csv`, [
    ["Code", "Asset", "Pool", "Acquired", "Method", "Cost", "Depreciation before this year", "This year", "Value at year end", "Posted", `Due to ${FY_MONTHS[month - 1]}`, "Disposed"],
    ...rows.map((r) => [r.code, r.name, r.pool, date(r.acquiredDate), life(r), r.cost, r.openingAccumulated, r.yearDepreciation, r.closingValue, r.posted, r.due, r.disposedDate ? date(r.disposedDate) : ""]),
  ]);
  const icon = "grid h-7 w-7 place-items-center rounded border border-slate-300 bg-white text-slate-700 hover:border-blue-400 hover:text-blue-700";

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col text-[13px]">
      <DocHeader title="Fixed asset register" branchName={p.branchName} fyCode={p.fyCode}
        right={p.branchId === "all" ? <span className="text-slate-500">Choose a branch to add or post</span> : <button type="button" className="inline-flex h-9 items-center gap-1.5 rounded bg-slate-800 px-3 font-semibold text-white" onClick={() => setPopup({ kind: "asset", row: null })}><Plus size={15} /> Add asset <span className="kbd !text-slate-800">F3</span></button>} />
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-5 py-2">
        <label className="flex items-center gap-2">Depreciation up to
          <select className={`${input} !w-32`} value={month} onChange={(e) => setMonth(Number(e.target.value))}>{FY_MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select>
        </label>
        {p.branchId !== "all" && <button type="button" className="btn btn-primary" onClick={() => setPopup({ kind: "post" })}>Post depreciation ({due})</button>}
        <input aria-label="Search assets" className={`${input} !w-64`} placeholder="Search code or name" value={search} onChange={(e) => setSearch(e.target.value)} />
        <span className="flex-1" />
        <button type="button" className="btn" onClick={exportRows}><Download size={14} /> Export</button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-5 py-3">
        {pending.length > 0 && (
          <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">
            <b>{pending.length} purchase line{pending.length > 1 ? "s" : ""} not yet in the register:</b>
            {pending.slice(0, 6).map((l) => <button key={l.id} type="button" className="underline" onClick={() => setPopup({ kind: "asset", row: null, billLine: l.id })}>{l.bill}: {l.name} ({l.units})</button>)}
            {pending.length > 6 && <span>and {pending.length - 6} more in Add asset</span>}
          </div>
        )}
        {notice && <p role="status" className="mb-2 rounded bg-emerald-50 px-3 py-2 text-emerald-900">{notice}</p>}
        {error && <p role="alert" className="mb-2 rounded bg-rose-50 px-3 py-2 text-rose-800">{error}</p>}
        <table className="w-full border-collapse bg-[#fdfcf8]">
          <thead className="sticky top-0"><tr>{["Fixed asset / particulars", "Rate", "Date of purchase", "Opening WDV", "Tax addition", "Cost", "Less: disposals", "Depreciation", "Closing WDV", "Posted", "Due now", ""].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>
            {POOLS.map((pool) => {
              const items = blockRows(pool);
              if (!items.length) return null;
              return <Fragment key={pool}>
                <tr key={`${pool}-heading`} className="bg-slate-100 font-bold text-slate-800">
                  <td className={td} colSpan={12}><span className="mr-2">Block {pool}</span>{blockTitle(pool)} <span className="ml-2 font-normal text-slate-500">({pool === "E" ? "amortisation" : `${POOL_RATE[pool]}% tax rate`})</span></td>
                </tr>
                {items.map((r) => (
                  <tr key={r.id} className={r.disposedDate ? "text-slate-400" : "hover:bg-blue-50"} onDoubleClick={() => setPopup({ kind: "asset", row: r })}>
                    <td className={td}><span className="font-mono">{r.code}</span> <span className="ml-2">{r.name}</span>{p.branchId === "all" && <span className="ml-2 text-[11px] text-slate-500">{r.branchName}</span>}{r.disposedDate && <span className="ml-2 text-[11px]">disposed {date(r.disposedDate)}</span>}</td>
                    <td className={`${td} text-center`}>{r.method === "WRITTEN_DOWN_VALUE" ? `${r.ratePercent}%` : life(r)}</td><td className={td}>{date(r.acquiredDate)}</td>
                    <td className={num}>{money(openingValue(r))}</td><td className={num}><span title="Tax depreciation fraction for the purchase period">{money(taxAddition(r))}</span>{taxThirds(r) && <span className="ml-1 text-[10px] text-slate-500">({additionLabel(r)})</span>}</td><td className={num}>{money(r.cost)}</td>
                    <td className={num}>{money(r.disposedDate ? r.proceeds : "0")}</td><td className={num}>{money(r.yearDepreciation)}</td><td className={num}>{money(r.closingValue)}</td>
                    <td className={num}>{money(r.posted)}</td><td className={num}>{money(r.due)}</td>
                    <td className={td}><div className="flex gap-1">
                      <button type="button" aria-label={`Edit ${r.code}`} title="Edit" className={icon} onClick={() => setPopup({ kind: "asset", row: r })}><Pencil size={14} /></button>
                      <button type="button" aria-label={`Dispose ${r.code}`} title={r.disposedDate ? "Change or undo disposal" : "Sold or scrapped"} className={icon} onClick={() => setPopup({ kind: "dispose", row: r })}><LogOut size={14} /></button>
                      {Number(r.posted) === Number(r.priorAccumulated) && <button type="button" aria-label={`Delete ${r.code}`} title="Delete" className={icon} onClick={() => { if (window.confirm(`Delete ${r.code} ${r.name}?`)) void act(async () => { await assetApi.remove(r.id, p.companyId, p.userId); return `${r.code} deleted.`; }); }}><Trash2 size={14} /></button>}
                    </div></td>
                  </tr>
                ))}
                <tr key={`${pool}-total`} className="bg-slate-50 font-bold">
                  <td className={`${td} text-right`} colSpan={3}>Block {pool} total</td><td className={num}>{blockOpening(items)}</td><td className={num}>{blockAdditions(items)}</td><td className={num}>{blockSum(items, "cost")}</td>
                  <td className={num}>{blockDisposals(items)}</td><td className={num}>{blockSum(items, "yearDepreciation")}</td><td className={num}>{total(items.map((r) => r.closingValue))}</td><td className={num}>{blockSum(items, "posted")}</td><td className={num}>{blockSum(items, "due")}</td><td className={td} />
                </tr>
              </Fragment>;
            })}
            {!rows.length && <tr><td className={`${td} py-6 text-center text-slate-500`} colSpan={12}>No assets yet. Add one with F3.</td></tr>}
            <tr className="bg-blue-100 font-bold">
              <td className={`${td} text-right`} colSpan={3}>Grand total</td><td className={num}>{total(rows.map(openingValue))}</td><td className={num}>{total(rows.map(taxAddition))}</td><td className={num}>{sum("cost")}</td>
              <td className={num}>{total(rows.map((r) => r.disposedDate ? r.proceeds : "0"))}</td><td className={num}>{sum("yearDepreciation")}</td><td className={num}>{sum("closingValue")}</td><td className={num}>{sum("posted")}</td><td className={num}>{sum("due")}</td><td className={td} />
            </tr>
          </tbody>
        </table>
        {data.runs.length > 0 && <>
          <h2 className="mb-1 mt-4 font-semibold">Posted runs</h2>
          <table className="border-collapse bg-[#fdfcf8]">
            <thead><tr>{["Voucher no.", "Voucher date", "Up to", "Amount", ""].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{data.runs.map((r) => (
              <tr key={r.id} className={r.reversed ? "text-slate-400" : ""}>
                <td className={`${td} font-mono`}>{r.voucherNumber}</td><td className={td}>{date(r.voucherDate)}</td>
                <td className={td}>{FY_MONTHS[r.month - 1]} {fyLabel(r.fy)}</td><td className={num}>{money(r.amount)}</td>
                <td className={td}>{r.reversed ? "Reversed" : <button type="button" className="text-blue-700 underline" onClick={() => { if (window.confirm(`Reverse ${r.voucherNumber}?`)) void act(async () => `Reversed with voucher ${(await assetApi.reverse(r.id, { companyId: p.companyId, userId: p.userId })).voucherNumber}.`); }}>Reverse</button>}</td>
              </tr>
            ))}</tbody>
          </table>
        </>}
      </div>
      {popup?.kind === "asset" && <AssetDialog row={popup.row} billLine={popup.billLine} lookups={lookups} companyId={p.companyId} branchId={popup.row?.branchId ?? Number(p.branchId)} userId={p.userId} calendar={p.calendar} onClose={() => setPopup(null)} onDone={done} />}
      {popup?.kind === "dispose" && <DisposeDialog row={popup.row} {...p} onClose={() => setPopup(null)} onDone={done} />}
      {popup?.kind === "post" && <PostDialog {...p} fy={fy} month={month} due={due} initialDate={inYear ? today : p.fyEnd.slice(0, 10)} onClose={() => setPopup(null)} onDone={done} />}
    </section>
  );
}

function DisposeDialog(p: Props & { row: AssetRow; onClose: () => void; onDone: (notice: string) => void }) {
  const r = p.row;
  const [date, setDate] = useState(r.disposedDate ?? todayLocal()), [proceeds, setProceeds] = useState(r.disposedDate ? r.proceeds : "");
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const send = async (on: string) => {
    setBusy(true); setError("");
    try {
      await assetApi.dispose(r.id, { companyId: p.companyId, userId: p.userId, date: on, proceeds: proceeds.trim() });
      p.onDone(on ? `${r.code} disposed. Post the sale or write-off entry in a voucher yourself.` : `${r.code} is back in the register.`);
    } catch (x) { setError((x as Error).message); setBusy(false); }
  };
  return (
    <FormDialog title={`${r.code}: sold or scrapped`} action="Save" busy={busy} error={error} onClose={p.onClose} onSave={() => void send(date)}>
      <div className="grid gap-1">Date of disposal<DateInput fieldName="disposedDate" value={date} onChange={setDate} calendar={p.calendar} hasError={false} onBlurField={() => {}} /></div>
      <label className="grid gap-1">Amount received<input className={input} inputMode="decimal" data-field="proceeds" value={proceeds} placeholder="0" onChange={(e) => setProceeds(e.target.value)} /></label>
      <p className="col-span-2 text-slate-500">Depreciation stops from the month of disposal. This does not remove the cost from the ledgers: pass that entry in a voucher.</p>
      {r.disposedDate && <button type="button" className="col-span-2 justify-self-start text-blue-700 underline" onClick={() => void send("")}>Undo disposal</button>}
    </FormDialog>
  );
}

function PostDialog(p: Props & { fy: number; month: number; due: string; initialDate: string; onClose: () => void; onDone: (notice: string) => void }) {
  const [date, setDate] = useState(p.initialDate), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const post = async () => {
    setBusy(true); setError("");
    try {
      const done = await assetApi.post({ companyId: p.companyId, branchId: Number(p.branchId), userId: p.userId, fy: p.fy, month: p.month, date });
      p.onDone(`Journal voucher ${done.voucherNumber} posted: ${money(done.amount)} for ${done.assets} asset(s).`);
    } catch (x) { setError((x as Error).message); setBusy(false); }
  };
  return (
    <FormDialog title={`Post depreciation up to ${FY_MONTHS[p.month - 1]}`} action="Post voucher" busy={busy} error={error} onClose={p.onClose} onSave={() => void post()}>
      <p className="col-span-2 rounded bg-slate-100 px-3 py-2">Debit depreciation expense, credit accumulated depreciation: <b>{p.due}</b>. Months already posted are not charged again.</p>
      <div className="grid gap-1">Voucher date<DateInput fieldName="voucherDate" value={date} onChange={setDate} calendar={p.calendar} hasError={false} onBlurField={() => {}} /></div>
    </FormDialog>
  );
}
