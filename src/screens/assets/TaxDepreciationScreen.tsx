import { useCallback, useEffect, useState } from "react";
import { Download, Pencil } from "lucide-react";
import { assetApi, type TaxPoolRow, type TaxRegister } from "../../api";
import { DocHeader } from "../../components/purchase/Bits";
import { POOL_LABEL, POOL_RATE, fyLabel } from "../../../shared/depreciation";
import type { StatusInfo } from "../../types";
import { useScreenRefresh } from "../../shell/useScreenRefresh";
import { FormDialog, download, fyFrom, input, money, num, td, th, total } from "./common";

type Props = { companyId: number; userId: number; companyName: string; fyCode: string; fyStart: string; setStatus: (s: StatusInfo) => void };
type Line = [label: string, key: keyof TaxPoolRow, strong?: boolean];
const LINES: Line[] = [
  ["Opening depreciation base", "opening"], ["Add: rest of last year's purchases", "broughtForward"], ["Add: repairs over the limit last year", "repairAdded"],
  ["Purchases Shrawan–Poush (3/3)", "cost3"], ["Purchases Magh–Chaitra (2/3)", "cost2"], ["Purchases Baisakh–Ashadh (1/3)", "cost1"],
  ["Add: purchases counted this year", "absorbed"], ["Less: sale proceeds", "disposals"], ["Depreciation base", "base", true],
  ["Depreciation", "depreciation", true], ["Closing balance", "closing", true],
  ["Repair and improvement spent", "repair"], ["Repair allowed (7% of base)", "repairAllowed"], ["Repair over limit (next year)", "repairExcess"],
  ["Total added next year", "carryForward"], ["Taxable gain on disposal", "gain"], ["Loss on emptied pool", "loss"],
];

export default function TaxDepreciationScreen(p: Props) {
  const fy = fyFrom(p.fyStart);
  const [data, setData] = useState<TaxRegister>({ pools: [], intangibles: [] });
  const [edit, setEdit] = useState<TaxPoolRow | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setData(await assetApi.tax(p.companyId, fy)); setError(""); } catch (e) { setError((e as Error).message); }
  }, [p.companyId, fy]);
  useEffect(() => { void load(); }, [load]);
  useScreenRefresh(load);
  useEffect(() => { p.setStatus({ mode: "new", count: data.pools.length, shown: data.pools.length, kind: "info", message: "Tax depreciation" }); }, [data.pools.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const value = (x: TaxPoolRow, k: keyof TaxPoolRow) => x[k] as string;
  const across = (k: keyof TaxPoolRow) => total(data.pools.map((x) => value(x, k)));
  const all = total([...data.pools.map((x) => x.depreciation), ...data.intangibles.map((x) => x.depreciation)]);
  const exportRows = () => download(`tax-depreciation-${fy}.csv`, [
    [p.companyName, `FY ${fyLabel(fy)}`], ["Particulars", ...data.pools.map((x) => `Pool ${x.pool}`)],
    ["Rate %", ...data.pools.map((x) => x.ratePercent ?? "")], ...LINES.map(([label, k]) => [label, ...data.pools.map((x) => value(x, k))]),
    [], ["Pool E", "Life (years)", "Cost", "Opening", "Added", "Amortisation", "Closing", "Gain", "Loss"],
    ...data.intangibles.map((x) => [`${x.code} ${x.name}`, x.lifeYears, x.cost, x.opening, x.addition, x.depreciation, x.closing, x.gain, x.loss]),
  ]);

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col text-[13px]">
      <DocHeader title="Tax depreciation" branchName="All branches" fyCode={p.fyCode}
        right={<button type="button" className="btn" onClick={exportRows}><Download size={14} /> Export</button>} />
      <div className="min-h-0 flex-1 overflow-auto px-5 py-3">
        {error && <p role="alert" className="mb-2 rounded bg-rose-50 px-3 py-2 text-rose-800">{error}</p>}
        <p className="mb-2 text-slate-600">Income Tax Act 2058, schedule 2. Total depreciation and amortisation: <b>{all}</b></p>
        <table className="border-collapse bg-[#fdfcf8]">
          <thead><tr><th className={th}>Particulars</th>{data.pools.map((x) => (
            <th key={x.pool} className={`${th} min-w-32`}>
                <span className="inline-flex items-center gap-2">Block {x.pool}: {POOL_LABEL[x.pool].replace(/^\w:\s*/, "")} {`(${x.ratePercent ?? POOL_RATE[x.pool]}%)`}
                <button type="button" aria-label={`Edit pool ${x.pool}`} title="Opening balance, repairs" onClick={() => setEdit(x)}><Pencil size={13} /></button></span>
            </th>
          ))}<th className={th}>Total</th></tr></thead>
          <tbody>{LINES.map(([label, key, strong]) => (
            <tr key={key} className={strong ? "bg-yellow-50 font-bold" : "hover:bg-blue-50"}>
              <td className={td}>{label}</td>{data.pools.map((x) => <td key={x.pool} className={num}>{money(value(x, key))}</td>)}<td className={num}>{across(key)}</td>
            </tr>
          ))}</tbody>
        </table>
        <h2 className="mb-1 mt-4 font-semibold">Block E: Intangibles (amortisation, asset by asset)</h2>
        <table className="border-collapse bg-[#fdfcf8]">
          <thead><tr>{["Asset", "Life (years)", "Cost", "Opening", "Added", "Amortisation", "Closing", "Gain", "Loss"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>
            {data.intangibles.map((x) => <tr key={x.id}>
              <td className={td}>{x.code} {x.name}</td><td className={num}>{x.lifeYears}</td>
              {[x.cost, x.opening, x.addition, x.depreciation, x.closing, x.gain, x.loss].map((v, i) => <td key={i} className={num}>{money(v)}</td>)}
            </tr>)}
            {!data.intangibles.length && <tr><td className={`${td} text-slate-500`} colSpan={9}>No intangibles. Add an asset with tax pool E in the register.</td></tr>}
          </tbody>
        </table>
      </div>
      {edit && <PoolDialog row={edit} fy={fy} companyId={p.companyId} userId={p.userId} onClose={() => setEdit(null)} onDone={() => { setEdit(null); void load(); }} />}
    </section>
  );
}

function PoolDialog(p: { row: TaxPoolRow; fy: number; companyId: number; userId: number; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState(p.row.input);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setError("");
    try {
      await assetApi.saveTax({ companyId: p.companyId, userId: p.userId, fy: p.fy, pool: p.row.pool, ...f, openingBase: f.openingBase.trim(), repair: f.repair.trim() });
      p.onDone();
    } catch (x) { setError((x as Error).message); setBusy(false); }
  };
  return (
    <FormDialog title={`Pool ${p.row.pool}, FY ${fyLabel(p.fy)}`} action="Save" busy={busy} error={error} onClose={p.onClose} onSave={() => void save()}>
      <label className="grid gap-1">Opening depreciation base
        <input className={input} inputMode="decimal" data-field="openingBase" value={f.openingBase} placeholder="Carried from last year" onChange={(e) => setF({ ...f, openingBase: e.target.value })} />
      </label>
      <label className="grid gap-1">Repair and improvement spent this year
        <input className={input} inputMode="decimal" data-field="repair" value={f.repair} onChange={(e) => setF({ ...f, repair: e.target.value })} />
      </label>
      <p className="col-span-2 text-slate-500">Type an opening base only for your first year here, taken from last year's tax return. Include last year's unabsorbed additions in it.</p>
      <label className="col-span-2 flex items-center gap-2"><input type="checkbox" checked={f.emptied} onChange={(e) => setF({ ...f, emptied: e.target.checked })} />Every asset in this pool was sold or scrapped this year</label>
      <label className="col-span-2 flex items-center gap-2"><input type="checkbox" checked={f.extraRate} onChange={(e) => setF({ ...f, extraRate: e.target.checked })} />Entity gets one third extra rate (from this year on)</label>
    </FormDialog>
  );
}
