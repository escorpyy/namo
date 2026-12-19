import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { Plus, Send, Trash2 } from "lucide-react";
import { FooterIconButton } from "../../components/FooterIconButton";
import { purchaseApi, returnsApi, type PDoc, type PLookups, type ReturnDocumentRow } from "../../api";
import { Combobox } from "../../components/Combobox";
import { DateInput } from "../../components/DateInput";
import { money } from "../../components/purchase/Bits";
import { useDialog } from "../../components/Dialog";
import { defaultDate, trimDec } from "../../lib/purchaseForm";
import { CountStrip, EntryFrame, HField, HeaderSummary, WideHeader, useEntryShell } from "../../components/purchase/EntryShell";
import { ProductInfoPanel, useProductInfo } from "../../components/purchase/ProductInfo";
import { VendorLedgerPeek } from "../../components/purchase/VendorLedgerPeek";
import { useEntryControl } from "../../lib/useEntryControl";
import { returnWords, shownDate, type ReturnsProps } from "./returnCommon";

type BillLine = { id: number; lineNumber: number; label: string; unit: string; qty: string; returnableQty: string; rate: string };
export type FreeLine = { key: number; productId: string; qty: string; rate: string; locationId: string; batchNo: string; expiryDate: string };
export type Term = { on: boolean; value: string };
export interface ReturnFormSnapshot {
  mode: "BILL" | "FREE"; partyId: string; subLedgerId: string; date: string; reason: string; noteNo: string; referenceNo: string; referenceDate: string;
  billId: string; qtys: Record<number, string>; lines: FreeLine[]; terms: Record<number, Term>; defaultsReady: boolean; invoiceLoaded: boolean; dirty: boolean;
}
interface NewReturnFormProps extends ReturnsProps {
  tabId: number; invoiceId?: number; lookups: PLookups; snapRef: MutableRefObject<ReturnFormSnapshot | null>;
  onMeta: (tabId: number, meta: { title: string; dirty: boolean }) => void;
  onPosted: (message: string, noteId?: number) => void;
}

let nextKey = 1;
const blank = (): FreeLine => ({ key: nextKey++, productId: "", qty: "", rate: "", locationId: "", batchNo: "", expiryDate: "" });

// A new return, in one of two ways:
//   against a bill  : pick the party and the bill, type how much of each line comes back; rates and charges follow the bill
//   without a bill  : very old goods, or goods from before this system; type the items, rates and charges yourself
export default function NewReturnForm(p: NewReturnFormProps) {
  const w = returnWords(p.kind), dlg = useDialog(), sales = p.kind === "SALES";
  const ec = useEntryControl(p.companyId, sales ? "SALES_RETURN" : "PURCHASE_RETURN");
  const a = sales ? "an invoice" : "a bill";
  const noteField = ec(sales ? "creditNoteNo" : "debitNoteNo"), reasonField = ec("reason");
  const restored = useRef(p.snapRef.current);
  const lk = p.lookups;
  const [mode, setMode] = useState<"BILL" | "FREE">(restored.current?.mode ?? "BILL");
  const [partyId, setPartyId] = useState(restored.current?.partyId ?? "");
  const [subLedgerId, setSubLedgerId] = useState(restored.current?.subLedgerId ?? "");
  const [date, setDate] = useState(restored.current?.date ?? defaultDate(undefined));
  const [reason, setReason] = useState(restored.current?.reason ?? "");
  const [noteNo, setNoteNo] = useState(restored.current?.noteNo ?? "");
  const [referenceNo, setReferenceNo] = useState(restored.current?.referenceNo ?? "");
  const [referenceDate, setReferenceDate] = useState(restored.current?.referenceDate ?? "");
  const [documents, setDocuments] = useState<ReturnDocumentRow[]>([]);
  const [billId, setBillId] = useState(restored.current?.billId ?? "");
  const [billLines, setBillLines] = useState<BillLine[]>([]);
  const [qtys, setQtys] = useState<Record<number, string>>(restored.current?.qtys ?? {});
  const [lines, setLines] = useState<FreeLine[]>(() => restored.current?.lines ?? [blank()]);
  const [terms, setTerms] = useState<Record<number, Term>>(restored.current?.terms ?? {});
  const [defaultsReady, setDefaultsReady] = useState(restored.current?.defaultsReady ?? false);
  const [invoiceLoaded, setInvoiceLoaded] = useState(restored.current?.invoiceLoaded ?? !p.invoiceId);
  const [userDirty, setUserDirty] = useState(restored.current?.dirty ?? false);
  const [busy, setBusy] = useState(false);

  const fail = (e: unknown) => void dlg.error((e as Error).message);
  useEffect(() => {
    if (restored.current?.defaultsReady) return;
    setDate(defaultDate(lk.fiscalYears.find((y) => y.code === p.fyCode)));
    setTerms(Object.fromEntries(lk.terms.filter((t) => t.isMandatory).map((t) => [t.id, { on: true, value: trimDec(t.defaultValue) }])));
    setDefaultsReady(true);
  }, [lk, p.fyCode]);

  // opened from "Return goods" on an invoice: the customer and the invoice are already known
  useEffect(() => {
    if (!p.invoiceId || invoiceLoaded) return;
    let live = true;
    returnsApi.invoice(p.invoiceId, p.companyId).then((inv) => { if (live) { setPartyId(String(inv.partyGLId)); setBillId(String(inv.id)); setInvoiceLoaded(true); } }).catch((e) => { if (live) fail(e); });
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.invoiceId, p.companyId, invoiceLoaded]);

  useEffect(() => {
    setDocuments([]);
    if (!partyId || mode !== "BILL") return;
    let live = true;
    returnsApi.documents({ companyId: p.companyId, branchId: p.branchId, kind: p.kind, partyGLId: Number(partyId) }).then((d) => { if (live) setDocuments(d); }).catch(fail);
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partyId, mode, p.companyId, p.branchId, p.kind]);

  useEffect(() => {
    setBillLines([]);
    if (!billId || !lk) return;
    let live = true;
    const read: Promise<BillLine[]> = sales
      ? returnsApi.invoice(Number(billId), p.companyId).then((inv) => inv.lines.map((l) => ({ id: l.id, lineNumber: l.lineNumber, label: `${l.code} ${l.description}`, unit: l.unit, qty: l.qty, returnableQty: l.returnableQty, rate: l.rate })))
      : purchaseApi.get("bills", Number(billId), p.companyId).then((d: PDoc & Record<string, any>) => d.lines.map((l: any) => ({ id: l.id, lineNumber: l.lineNumber, label: `${l.code ?? ""} ${l.description ?? ""}`.trim(), unit: l.unitCode ?? "", qty: l.qty, returnableQty: l.returnableQty, rate: l.rate })));
    read.then((rows) => { if (live) setBillLines(rows.filter((r) => Number(r.returnableQty) > 0)); }).catch(fail);
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [billId, lk, p.companyId, sales]);

  const dirty = userDirty || (!!(billId && Object.values(qtys).some(Boolean)) || lines.some((l) => l.productId || l.qty) || !!reason || !!referenceNo);
  useEffect(() => {
    p.snapRef.current = { mode, partyId, subLedgerId, date, reason, noteNo, referenceNo, referenceDate, billId, qtys, lines, terms, defaultsReady, invoiceLoaded, dirty };
  }, [mode, partyId, subLedgerId, date, reason, noteNo, referenceNo, referenceDate, billId, qtys, lines, terms, defaultsReady, invoiceLoaded, dirty, p.snapRef]);
  useEffect(() => { p.onMeta(p.tabId, { title: "New return", dirty }); }, [dirty, p.tabId, p.onMeta]);
  useEffect(() => {
    p.setStatus({ mode: "new", count: 0, shown: 0, message: `New ${w.title.toLowerCase()}: the goods ${w.goods} when it is posted.`, kind: "info", hints: [] });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const products = useMemo(() => lk.products.filter((x) => x.isActive && (x.type === "STOCK" || x.type === "NON_STOCK")), [lk]);
  const usableTerms = useMemo(() => lk.terms.filter((t) => t.isActive && !t.isProductwise && t.category !== "COSTING").sort((a, b) => a.sequence - b.sequence), [lk]);

  const party = lk.vendors.find((v) => String(v.id) === partyId);
  const subs = lk.subLedgers.filter((s) => String(s.generalLedgerId) === partyId && s.isActive);
  const setLine = (key: number, patch: Partial<FreeLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const picked = () => billLines.filter((l) => (qtys[l.id] ?? "").trim() !== "");
  const body = (): { against: boolean; value: Record<string, unknown> } | string => {
    if (date === "" || date.startsWith("?")) return "Enter the return date.";
    if (!partyId) return `Choose the ${w.party.toLowerCase()}.`;
    const base = { userId: p.userId, companyId: p.companyId, branchId: p.branchId, kind: p.kind, returnDate: date, reason: reason.trim() };
    if (mode === "BILL") {
      if (!billId) return `Choose the ${w.bill}.`;
      if (!picked().length) return "Enter the quantity returned on at least one line.";
      return sales
        ? { against: true, value: { ...base, salesInvoiceId: Number(billId), partyNoteNo: noteNo.trim(), lines: picked().map((l) => ({ salesInvoiceLineId: l.id, qty: qtys[l.id].trim() })) } }
        : { against: true, value: { ...base, billId: Number(billId), debitNoteNo: noteNo.trim(), lines: picked().map((l) => ({ billLineId: l.id, qty: qtys[l.id].trim() })) } };
    }
    if (referenceDate.startsWith("?")) return "The old bill date is not complete.";
    const filled = lines.filter((l) => l.productId || l.qty || l.rate);
    if (!filled.length) return "Enter at least one item.";
    if (filled.some((l) => !l.productId || !l.qty || !l.rate)) return "Every item needs a product, quantity and rate.";
    if (filled.some((l) => l.expiryDate.startsWith("?"))) return "An expiry date is not complete.";
    return {
      against: false,
      value: {
        ...base, partyGLId: Number(partyId), subLedgerId: subLedgerId ? Number(subLedgerId) : null, partyNoteNo: noteNo.trim(), referenceNo: referenceNo.trim(), referenceDate: referenceDate || null,
        lines: filled.map((l) => ({ productId: Number(l.productId), qty: l.qty.trim(), rate: l.rate.trim(), locationId: l.locationId ? Number(l.locationId) : null, batchNo: l.batchNo.trim(), expiryDate: l.expiryDate || null })),
        terms: usableTerms.filter((t) => terms[t.id]?.on).map((t) => ({ termId: t.id, value: t.category === "ROUNDED" ? null : terms[t.id].value.trim() || null })),
      },
    };
  };

  // the figures the server would post are shown first; nothing is saved until they are accepted
  const post = async () => {
    const b = body();
    if (typeof b === "string") return void dlg.warning(b);
    setBusy(true);
    try {
      const t = await returnsApi.preview(b.value);
      const ok = await dlg.confirm(`Goods ${money(t.basicAmount)}, charges ${money(t.termAmount)}, total ${money(t.totalAmount)}. The goods ${w.goods}. A posted return cannot be edited, only reversed.`, { title: "Post this return?", confirmLabel: "Post return" });
      if (!ok) return;
      if (b.against && !sales) {
        const r = (await purchaseApi.action("bills", Number(billId), p.companyId, "return", b.value)).result;
        p.onPosted(`Return ${r.invoiceNumber} posted for ${money(r.totalAmount)} (voucher ${r.voucherNumber}).`);
      } else {
        const r = (await returnsApi.create(b.value)).result;
        p.onPosted(`Return ${r.noteNumber} posted for ${money(r.totalAmount)} (voucher ${r.voucherNumber}).`, r.id);
      }
    } catch (e) { fail(e); }
    finally { setBusy(false); }
  };

  const label = "block text-[12px] text-slate-600";
  const noop = () => {};
  const shell = useEntryShell({ storageKey: sales ? "return.sales" : "return.purchase", errors: {}, partyField: "party", firstLine: mode === "BILL" ? '[data-field^="return.billLines"]' : '[data-field="return.freeLines.0.qty"]' });
  const focusedProduct = mode === "FREE" ? lines[Math.min(shell.focusLine, lines.length - 1)]?.productId ?? "" : "";
  const productInfo = useProductInfo(p.companyId, p.branchId, focusedProduct);
  const headerDone = !!partyId && !!date && !date.startsWith("?") && (mode === "FREE" ? !!reason.trim() && (!party?.requiresSubLedger || !!subLedgerId) : !!billId);
  const ledgerFy = lk.fiscalYears.find((y) => y.startDate <= date && date <= y.endDate)?.code ?? p.fyCode;
  const totalQty = mode === "BILL" ? picked().reduce((a, l) => a + (Number(qtys[l.id]) || 0), 0) : lines.reduce((a, l) => a + (Number(l.qty) || 0), 0);
  return (
    <div onChangeCapture={() => setUserDirty(true)} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <EntryFrame shell={shell} partyLabel={w.party} partyName={party?.name}
        onFormKeyDown={(e) => shell.formKeyDown(e, { headerDone, ro: false, afterHeader: mode === "BILL" ? '[data-field^="return.billLines"]' : '[data-field="return.freeLines.0.qty"]' })}
        summary={<HeaderSummary shell={shell} items={[party?.name ?? w.party, mode === "BILL" ? `${sales ? "Invoice" : "Bill"} ${documents.find((d) => String(d.id) === billId)?.number ?? "—"}` : "Without bill", shownDate(date, p.calendar)]} />}
        header={<WideHeader>
          <HField label="How" span={10}>
            <div className="flex flex-wrap gap-4 pt-1" role="radiogroup" aria-label="How the return is made">
              {([["BILL", `Against ${a}`], ["FREE", `Without ${a} (very old or legacy goods)`]] as const).map(([value, text]) => (
                <label key={value} className="flex items-center gap-1.5 text-[12px] font-medium"><input type="radio" name="returnMode" checked={mode === value} onChange={() => { setMode(value); setBillId(""); setQtys({}); }} /> {text}</label>
              ))}
            </div>
          </HField>
          <HField label={w.party} span={4} required><Combobox fieldName="party" required value={partyId} onChange={(v) => { if (v !== partyId) { setPartyId(v); setSubLedgerId(""); setBillId(""); setQtys({}); } }} options={lk.vendors.filter((v) => v.isActive).map((v) => ({ value: String(v.id), label: `${v.name} (${v.code})` }))} placeholder={`Choose ${w.party.toLowerCase()}`} /></HField>
          {mode === "BILL"
            ? <HField label={sales ? "Invoice" : "Bill"} span={4} required><Combobox fieldName="bill" required disabled={!partyId} value={billId} onChange={(v) => { if (v !== billId) { setBillId(v); setQtys({}); } }} options={documents.map((d) => ({ value: String(d.id), label: `${d.number} · ${shownDate(d.date, p.calendar)} · ${money(d.totalAmount)} · ${d.fiscalYear}` }))} placeholder={partyId && !documents.length ? `No ${w.bills} with goods to return` : `Choose ${w.bill}`} /></HField>
            : party?.requiresSubLedger ? <HField label="Sub-ledger" span={4} required><Combobox fieldName="subLedger" required value={subLedgerId} onChange={setSubLedgerId} options={subs.map((s) => ({ value: String(s.id), label: `${s.name} (${s.code})` }))} /></HField> : null}
          <HField label={`Return date (${p.calendar})`} span={2} required><DateInput fieldName="returnDate" value={date} onChange={setDate} calendar={p.calendar} hasError={false} onBlurField={noop} /></HField>
          {mode === "FREE" && <HField label="Old bill no. (if known)" span={2}><input data-field="return.referenceNo" className="fld" maxLength={40} value={referenceNo} onChange={(e) => setReferenceNo(e.target.value)} /></HField>}
          {mode === "FREE" && <HField label={`Old bill date (${p.calendar})`} span={2}><DateInput fieldName="referenceDate" value={referenceDate} onChange={setReferenceDate} calendar={p.calendar} hasError={false} onBlurField={noop} /></HField>}
          {noteField.show && <HField label={w.note + (noteField.mandatory ? " *" : "")} span={2}><input data-field="return.noteNo" className="fld" maxLength={30} value={noteNo} onChange={(e) => setNoteNo(e.target.value)} /></HField>}
          {(reasonField.show || mode === "FREE") && <HField label={`Reason${reasonField.mandatory || mode === "FREE" ? " *" : ""}`} span={4}><input data-field="return.reason" className="fld" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} /></HField>}
        </WideHeader>}
        lines={<div className="lg-card min-h-0 flex-1 overflow-auto p-2">
          {mode === "BILL" && !billId && <p className="p-3 text-[12px] text-slate-500">Choose the {w.party.toLowerCase()} and the {w.bill} to list what can come back.</p>}
          {mode === "BILL" && billId && (
            <div className="overflow-x-auto">
          <table className="xl-table w-full">
            <thead><tr><th className="text-left">#</th><th className="text-left">Product</th><th className="text-right">Rate</th><th className="text-right">Billed</th><th className="text-right">Can return</th><th className="text-right">Return qty</th></tr></thead>
            <tbody>
              {billLines.map((l) => (
                <tr key={l.id}>
                  <td>{l.lineNumber}</td><td>{l.label}</td><td className="text-right tabular-nums">{money(l.rate)}</td>
                  <td className="text-right tabular-nums">{trimDec(l.qty)} {l.unit}</td><td className="text-right tabular-nums">{trimDec(l.returnableQty)}</td>
                  <td className="text-right"><input data-field={`return.billLines.${l.id}.qty`} className="fld w-28 text-right" inputMode="decimal" aria-label={`Return quantity, line ${l.lineNumber}`} value={qtys[l.id] ?? ""} onChange={(e) => setQtys((q) => ({ ...q, [l.id]: e.target.value }))} /></td>
                </tr>
              ))}
            </tbody>
          </table>
              <p className="mt-1 text-[12px] text-slate-500">The {w.bill}'s discount and VAT are returned in the same share as the goods.</p>
            </div>
          )}
          {mode === "FREE" && (
            <>
              <div className="mt-3 grid gap-2">
            {lines.map((l, i) => {
              const product = products.find((x) => String(x.id) === l.productId);
              return (
                <div key={l.key} className="flex flex-wrap items-start gap-2 rounded border border-slate-200 p-2">
                  <div className={`${label} min-w-[220px] flex-[2]`}>Item {i + 1}<Combobox fieldName={`product${i}`} value={l.productId} placeholder="Choose product"
                    onChange={(v) => { const x = products.find((q) => String(q.id) === v); const rate = sales ? x?.salesRate : x?.purchaseRate; setLine(l.key, { productId: v, rate: rate && Number(rate) ? trimDec(rate) : "", locationId: x?.defaultLocationId ? String(x.defaultLocationId) : "", batchNo: "", expiryDate: "" }); }}
                    options={products.map((x) => ({ value: String(x.id), label: `${x.description} (${x.code})` }))} /></div>
                  <label className={`${label} w-24`}>Qty {lk.units.find((u) => u.id === product?.baseUnitId)?.code ?? ""}<input data-field={`return.freeLines.${i}.qty`} className="fld text-right" inputMode="decimal" value={l.qty} onChange={(e) => setLine(l.key, { qty: e.target.value })} /></label>
                  <label className={`${label} w-28`}>Rate<input data-field={`return.freeLines.${i}.rate`} className="fld text-right" inputMode="decimal" value={l.rate} onChange={(e) => setLine(l.key, { rate: e.target.value })} /></label>
                  {product?.type === "STOCK" && lk.locations.length > 0 && <div className={`${label} w-40`}>Location<Combobox fieldName={`location${i}`} value={l.locationId} onChange={(v) => setLine(l.key, { locationId: v })} options={lk.locations.map((x) => ({ value: String(x.id), label: x.name }))} /></div>}
                  {product?.tracksBatch && <label className={`${label} w-32`}>Batch *<input data-field={`return.freeLines.${i}.batchNo`} className="fld" maxLength={50} value={l.batchNo} onChange={(e) => setLine(l.key, { batchNo: e.target.value })} /></label>}
                  {product?.tracksExpiry && <label className={`${label} w-36`}>Expiry ({p.calendar}){sales ? " *" : ""}<DateInput fieldName={`expiry${i}`} value={l.expiryDate} onChange={(v) => setLine(l.key, { expiryDate: v })} calendar={p.calendar} hasError={false} onBlurField={noop} /></label>}
                  <button type="button" className="btn mt-4" aria-label={`Remove item ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><Trash2 size={14} /></button>
                </div>
              );
            })}
          </div>
          <button type="button" className="btn mt-2" onClick={() => { setUserDirty(true); setLines((ls) => [...ls, blank()]); }}><Plus size={14} /> Add item</button>
              {usableTerms.length > 0 && (
            <fieldset className="mt-3">
              <legend className="text-[12px] font-semibold text-slate-600">Discount and VAT on the whole return (tick what applied on the old bill)</legend>
              <div className="mt-1 flex flex-wrap gap-x-6 gap-y-2">
                {usableTerms.map((t) => {
                  const state = terms[t.id] ?? { on: false, value: trimDec(t.defaultValue) };
                  const set = (patch: Partial<Term>) => setTerms((all) => ({ ...all, [t.id]: { ...state, ...patch } }));
                  return (
                    <div key={t.id} className="flex items-center gap-1.5">
                      <label className="flex items-center gap-1.5"><input type="checkbox" checked={state.on} disabled={t.isMandatory} onChange={(e) => set({ on: e.target.checked })} /> {t.name}</label>
                      {t.category !== "ROUNDED" && <><input data-field={`return.terms.${t.id}.value`} className="fld w-20 text-right" inputMode="decimal" aria-label={`${t.name} value`} disabled={!state.on || !t.isEditable} value={state.value} onChange={(e) => set({ value: e.target.value })} /><span className="text-slate-500">{t.defaultCalcType === "PERCENT" ? "%" : "amount"}</span></>}
                    </div>
                  );
                })}
              </div>
            </fieldset>
          )}
            </>
          )}
        </div>}
        partyPanel={<div className="space-y-0.5 px-2 py-1.5 text-[12px]">
          {party ? <><div className="truncate font-semibold text-ink" title={party.name}>{party.name}</div>
            {party.paymentTermDays != null && <div className="flex justify-between text-slate-600"><span>{sales ? "Credit days" : "Payment terms"}</span><span>{party.paymentTermDays} days</span></div>}
            {party.creditLimit && <div className="flex justify-between text-slate-600"><span>Credit limit</span><span className="tabular-nums">{money(party.creditLimit)}</span></div>}</>
            : <p className="text-slate-500">Choose the {w.party.toLowerCase()}.</p>}
        </div>}
        stockPanel={<ProductInfoPanel lookups={lk} productId={focusedProduct} info={productInfo} calendar={p.calendar} currentRate="" />}
        ledger={<VendorLedgerPeek companyId={p.companyId} branchId={p.branchId} branchName={p.branchName} fiscalYear={ledgerFy} date={date} vendorGLId={partyId} subLedgerId={subLedgerId} calendar={p.calendar} />}
        footerMain={<CountStrip items={[[mode === "BILL" ? "Lines returning" : "Items", mode === "BILL" ? picked().length : lines.filter((l) => l.productId).length], ["Total qty", totalQty]]} />}
        footerButtons={<FooterIconButton primary data-save-button icon={Send} label="Review and post" disabled={busy} onClick={() => void post()} />} />
    </div>
  );
}
