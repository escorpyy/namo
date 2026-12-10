import { Plus, X } from "lucide-react";
import { SelectInput, TextInput } from "../../components/purchase/BillTables";

// Finished goods receipt: what it cost to make besides the materials. One row per charge: the ledger it belongs to and the amount.
export interface CostRow { generalLedgerId: string; amount: string; remarks: string }
export const blankCost = (): CostRow => ({ generalLedgerId: "", amount: "", remarks: "" });
export const costTotal = (rows: CostRow[]) => rows.reduce((a, r) => a + (Number(r.amount) || 0), 0);
export const isBlankCost = (r: CostRow) => !r.generalLedgerId && !r.amount.trim() && !r.remarks.trim();

// What the form says is wrong with the cost rows, or "" when they are fine. A half-filled row is an error; an empty one is ignored.
export function costError(rows: CostRow[]): string {
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (isBlankCost(r)) continue;
    if (!r.generalLedgerId) return `Factory cost ${i + 1}: choose the ledger.`;
    const n = Number(r.amount);
    if (!r.amount.trim() || !Number.isFinite(n) || n <= 0) return `Factory cost ${i + 1}: enter an amount more than zero.`;
  }
  return "";
}

const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function FactoryCosts({ rows, ledgers, onChange, readOnly, error, materials, qty, unitCost }: {
  rows: CostRow[]; ledgers: { id: number; code: string; name: string }[]; onChange: (rows: CostRow[]) => void; readOnly: boolean; error?: string;
  materials: number | null; qty: number; unitCost: number | null;
}) {
  const set = (i: number, c: Partial<CostRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...c } : r)));
  const factory = costTotal(rows), total = (materials ?? 0) + factory;
  const per = unitCost ?? (qty > 0 && materials !== null ? total / qty : null);
  return (
    <section aria-label="Factory costs" className="rounded-lg border border-slate-200 bg-white">
      <div className="flex items-center justify-between border-b border-slate-100 px-3 py-1.5">
        <h3 className="text-[12px] font-semibold uppercase tracking-wide text-slate-500">Factory costs</h3>
        {!readOnly && <button type="button" className="btn" onClick={() => onChange([...rows, blankCost()])}><Plus size={13} /> Add cost</button>}
      </div>
      <div className="grid gap-3 p-3 md:grid-cols-[minmax(0,1fr)_260px]">
        <div className="space-y-1.5">
          {rows.length === 0 && <p className="text-[12px] text-slate-500">Labour, power, rent of the plant… Add each cost against its ledger; it is added to the cost of the finished goods.</p>}
          {rows.map((r, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,2fr)_110px_minmax(0,1.4fr)_28px] items-center gap-1.5">
              <SelectInput name={`cost-ledger-${i}`} label={`Cost ${i + 1} ledger`} value={r.generalLedgerId} disabled={readOnly} onChange={(v) => set(i, { generalLedgerId: v })}>
                <option value="">Choose ledger</option>
                {ledgers.map((l) => <option key={l.id} value={String(l.id)}>{l.code} · {l.name}</option>)}
                {r.generalLedgerId && !ledgers.some((l) => String(l.id) === r.generalLedgerId) && <option value={r.generalLedgerId}>Ledger {r.generalLedgerId}</option>}
              </SelectInput>
              <TextInput name={`cost-amount-${i}`} label={`Cost ${i + 1} amount`} value={r.amount} readOnly={readOnly} max={18} onChange={(v) => set(i, { amount: v.replace(/[^0-9.]/g, "") })} />
              <TextInput name={`cost-remarks-${i}`} label={`Cost ${i + 1} note`} value={r.remarks} readOnly={readOnly} max={255} onChange={(v) => set(i, { remarks: v })} />
              {!readOnly ? <button type="button" aria-label={`Remove cost ${i + 1}`} className="grid h-7 w-7 place-items-center rounded text-slate-400 hover:bg-slate-100 hover:text-rose-600" onClick={() => onChange(rows.filter((_, j) => j !== i))}><X size={14} /></button> : <span />}
            </div>
          ))}
          {error && <p className="text-[12px] text-rose-600">{error}</p>}
        </div>
        <dl className="space-y-0.5 self-start rounded-md bg-slate-50 px-3 py-2 text-[12.5px]" aria-label="Cost build-up">
          <div className="flex justify-between"><dt className="text-slate-500">Materials issued</dt><dd className="tabular-nums">{materials === null ? "—" : money(materials)}</dd></div>
          <div className="flex justify-between"><dt className="text-slate-500">Factory costs</dt><dd className="tabular-nums">{money(factory)}</dd></div>
          <div className="flex justify-between border-t border-slate-200 pt-0.5 font-semibold"><dt>Total cost</dt><dd className="tabular-nums">{materials === null ? "—" : money(total)}</dd></div>
          <div className="flex justify-between"><dt className="text-slate-500">Quantity received</dt><dd className="tabular-nums">{qty}</dd></div>
          <div className="flex justify-between font-semibold text-ink"><dt>Cost per unit</dt><dd className="tabular-nums">{per === null || !Number.isFinite(per) ? "—" : per.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 })}</dd></div>
        </dl>
      </div>
    </section>
  );
}
