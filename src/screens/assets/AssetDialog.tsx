import { useEffect, useMemo, useState } from "react";
import { assetApi, type AssetLookups, type AssetRow } from "../../api";
import { DateInput } from "../../components/DateInput";
import { MasterReferencePicker, type ReferenceOption } from "../../components/MasterReferencePicker";
import { todayLocal } from "../../lib/ledgerReportLayout";
import { POOLS, POOL_LABEL } from "../../../shared/depreciation";
import { FormDialog, input } from "./common";

export function AssetDialog(p: {
  row: AssetRow | null; billLine?: number; lookups: AssetLookups; companyId: number; branchId: number; userId: number; calendar: "BS" | "AD";
  onClose: () => void; onDone: (notice: string) => void;
}) {
  const r = p.row;
  const [f, setF] = useState({
    billLine: "", productId: String(r?.productId ?? ""), name: r?.name ?? "", pool: r?.pool ?? "B", acquiredDate: r?.acquiredDate ?? todayLocal(), startDate: r?.startDate ?? "",
    cost: r?.cost ?? "", salvage: r?.salvage ?? "", method: r?.method ?? "STRAIGHT_LINE", lifeYears: r?.lifeMonths ? String(r.lifeMonths / 12) : "",
    ratePercent: r?.ratePercent ?? "", priorAccumulated: r?.priorAccumulated ?? "", inTaxOpening: r?.inTaxOpening ?? false,
    assetGLId: String(r?.assetGLId ?? ""), accumulatedGLId: String(r?.accumulatedGLId ?? ""), expenseGLId: String(r?.expenseGLId ?? ""), remarks: r?.remarks ?? "",
  });
  const [units, setUnits] = useState(""), [split, setSplit] = useState(false);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof f>) => setF((v) => ({ ...v, ...patch }));
  const locked = !!r?.hasPostings;
  const fromProduct = (id: string) => {
    const x = p.lookups.products.find((y) => String(y.id) === id);
    return x ? { productId: id, assetGLId: String(x.assetGLId), accumulatedGLId: String(x.accumulatedGLId), expenseGLId: String(x.expenseGLId), name: f.name || x.name } : { productId: id };
  };
  const picked = p.lookups.billLines.find((x) => String(x.id) === f.billLine);
  const billLinked = !!picked;
  const productOptions = useMemo<ReferenceOption[]>(() => p.lookups.products.map((x) => ({ value: String(x.id), label: x.name, name: x.name })), [p.lookups.products]);
  const ledgerOptions = useMemo<ReferenceOption[]>(() => p.lookups.ledgers.map((x) => ({ value: String(x.id), label: x.name, name: x.name, code: x.code })), [p.lookups.ledgers]);
  const fromBill = (id: string) => {
    const l = p.lookups.billLines.find((x) => String(x.id) === id);
    set(l ? { ...fromProduct(String(l.productId)), billLine: id, name: l.name, cost: l.amount, acquiredDate: l.date, startDate: "" } : { billLine: id });
    setUnits(l ? String(l.units) : ""); setSplit(false);
  };
  // fewer units than the line has left take that share of its cost
  const takeUnits = (v: string) => {
    setUnits(v);
    const n = Number(v);
    if (picked && n > 0 && n <= picked.units) set({ cost: (Math.round((Number(picked.amount) * 100 * n) / picked.units) / 100).toFixed(2) });
  };
  useEffect(() => { if (p.billLine) fromBill(String(p.billLine)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    const months = Math.round(Number(f.lifeYears || 0) * 12);
    if (!billLinked && (!f.assetGLId || !f.accumulatedGLId || !f.expenseGLId)) return setError("Choose the three ledgers.");
    setBusy(true); setError("");
    try {
      const done = await assetApi.save(r?.id ?? null, {
        companyId: p.companyId, branchId: p.branchId, userId: p.userId, name: f.name, pool: f.pool, productId: Number(f.productId) || null,
        purchaseBillLineId: r ? r.purchaseBillLineId : Number(f.billLine) || null, units: !r && picked ? units.trim() : "", split: !r && !!picked && split, acquiredDate: f.acquiredDate, startDate: f.startDate, cost: f.cost.trim(), salvage: f.salvage.trim(),
        method: f.method, lifeMonths: months || null, ratePercent: String(f.ratePercent).trim(), priorAccumulated: f.priorAccumulated.trim(), inTaxOpening: f.inTaxOpening,
        assetGLId: Number(f.assetGLId), accumulatedGLId: Number(f.accumulatedGLId), expenseGLId: Number(f.expenseGLId), remarks: f.remarks,
      });
      p.onDone(`${done.code} saved.`);
    } catch (x) { setError((x as Error).message); setBusy(false); }
  }

  const ledger = (label: string, key: "assetGLId" | "accumulatedGLId" | "expenseGLId", disabled = false, className = "") => (
    <label className={`grid gap-1 ${className}`}>
      <MasterReferencePicker fieldName={key} label={label} scopeKey="general-ledgers" contextKey={String(p.companyId)} value={f[key]} options={ledgerOptions} required disabled={disabled} placeholder={`Choose ${label.toLowerCase()}…`} onChange={(v) => set({ [key]: v })} />
    </label>
  );
  const text = (label: string, key: "name" | "cost" | "salvage" | "lifeYears" | "ratePercent" | "priorAccumulated" | "remarks", extra: Record<string, unknown> = {}) => (
    <label className={`grid gap-1 ${key === "name" || key === "remarks" ? "col-span-2" : ""}`}>{label}
      <input className={input} data-field={key} value={f[key]} onChange={(e) => set({ [key]: e.target.value })} {...extra} />
    </label>
  );
  const billLines = p.lookups.billLines.filter((l) => l.branchId === p.branchId);

  return (
    <FormDialog title={r ? `${r.code}: edit asset` : "Add asset"} action="Save" busy={busy} error={error} onClose={p.onClose} onSave={() => void save()} wide>
      {locked && <p className="col-span-2 rounded bg-amber-50 px-3 py-2 text-amber-900">Depreciation is posted, so cost, method, life and ledgers are locked. Reverse the runs to change them.</p>}
      {!r && billLines.length > 0 && (
        <label className="col-span-2 grid gap-1">From a purchase bill (optional)
          <select className={input} data-field="billLine" value={f.billLine} onChange={(e) => fromBill(e.target.value)}>
            <option value="">Type it myself</option>{billLines.map((l) => <option key={l.id} value={l.id}>{l.bill}: {l.name}, {l.units} unit(s), {l.amount}</option>)}
          </select>
        </label>
      )}
      {!r && picked && <>
        <label className="grid gap-1">Units in this entry (of {picked.units})
          <input className={input} inputMode="decimal" data-field="units" value={units} onChange={(e) => takeUnits(e.target.value)} />
        </label>
        {Number(units) >= 2 && Number.isInteger(Number(units)) ? (
          <label className="flex items-end gap-2 pb-1.5"><input type="checkbox" data-field="split" checked={split} onChange={(e) => setSplit(e.target.checked)} />Make {units} separate assets (cost shared equally)</label>
        ) : <span />}
        {Number(picked.outside) !== 0 && <p className="col-span-2 rounded bg-amber-50 px-3 py-2 text-amber-900">{picked.outside} of this cost is in other ledgers, not the Asset GL (older bill, service bill or import assessment). Pass a journal voucher to move it.</p>}
      </>}
      <label className="grid gap-1">Fixed asset product (fills the ledgers)
        <MasterReferencePicker fieldName="productId" label="Fixed asset product" scopeKey="fixed-asset-products" contextKey={String(p.companyId)} value={f.productId} options={productOptions} disabled={locked || billLinked} placeholder="None" onChange={(v) => set(fromProduct(v))} />
      </label>
      {text("Asset name", "name", { maxLength: 150, disabled: billLinked })}
      <label className="col-span-2 grid gap-1">Tax pool
        <select className={input} data-field="pool" value={f.pool} onChange={(e) => set({ pool: e.target.value as AssetRow["pool"], ...(e.target.value === "E" ? { method: "STRAIGHT_LINE" } : {}) })}>
          {POOLS.map((x) => <option key={x} value={x}>{POOL_LABEL[x]}</option>)}
        </select>
      </label>
      <div className="grid gap-1">Date acquired<DateInput fieldName="acquiredDate" value={f.acquiredDate} onChange={(v) => set({ acquiredDate: v })} calendar={p.calendar} hasError={false} disabled={billLinked} onBlurField={() => {}} /></div>
      <div className="grid gap-1">In use from (blank = acquired)<DateInput fieldName="startDate" value={f.startDate} onChange={(v) => set({ startDate: v })} calendar={p.calendar} hasError={false} onBlurField={() => {}} /></div>
      {text("Cost", "cost", { inputMode: "decimal", disabled: locked || billLinked })}
      {text("Salvage value", "salvage", { inputMode: "decimal", disabled: locked, placeholder: "0" })}
      <label className="grid gap-1">Book method
        <select className={input} data-field="method" value={f.method} disabled={locked || f.pool === "E"} onChange={(e) => set({ method: e.target.value as AssetRow["method"] })}>
          <option value="STRAIGHT_LINE">{f.pool === "E" ? "Amortisation (straight line)" : "Straight line"}</option><option value="WRITTEN_DOWN_VALUE">Written down value</option>
        </select>
      </label>
      {f.method === "STRAIGHT_LINE" ? text("Useful life (years)", "lifeYears", { inputMode: "decimal", disabled: locked }) : text("Rate % per year", "ratePercent", { inputMode: "decimal", disabled: locked })}
      {text("Book depreciation already charged", "priorAccumulated", { inputMode: "decimal", disabled: locked, placeholder: "0" })}
      {f.pool !== "E" ? (
        <label className="flex items-end gap-2 pb-1.5"><input type="checkbox" data-field="inTaxOpening" checked={f.inTaxOpening} onChange={(e) => set({ inTaxOpening: e.target.checked })} />Already inside the pool's opening tax base</label>
      ) : <span />}
      {ledger("Asset ledger", "assetGLId", locked || billLinked)}
      {ledger("Accumulated depreciation ledger", "accumulatedGLId", locked || billLinked)}
      {ledger("Depreciation expense ledger", "expenseGLId", locked || billLinked, "col-start-1")}
      {text("Remarks", "remarks", { maxLength: 200 })}
    </FormDialog>
  );
}
