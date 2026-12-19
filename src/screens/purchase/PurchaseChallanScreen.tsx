import { NumberField } from "../../components/purchase/NumberField";
import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCheck, FileText } from "lucide-react";
import { FooterIconButton } from "../../components/FooterIconButton";
import { purchaseApi, type PDoc, type PListRow, type PLookups } from "../../api";
import type { EntryTabProps } from "../../components/purchase/DocWorkspace";
import { Combobox, type ComboOption } from "../../components/Combobox";
import { COMMON_HELP, HINTS, focusStep, money } from "../../components/purchase/Bits";
import { DateCell, RemarksTable, TextInput } from "../../components/purchase/BillTables";
import { AgentPicker, SubLedgerPicker, VendorPicker, useVendorOptions } from "../../components/purchase/HeadFields";
import { CountStrip, EMPTY_LOOKUPS, EntryButtons, EntryFrame, HField, HeaderSummary, WideHeader, useEntryShell } from "../../components/purchase/EntryShell";
import { ProductInfoPanel, useProductInfo } from "../../components/purchase/ProductInfo";
import { VendorLedgerPeek } from "../../components/purchase/VendorLedgerPeek";
import { Dialog } from "../../components/Dialog";
import { ShortcutsOverlay } from "../../components/ShortcutsOverlay";
import { adToBs } from "../../lib/nepaliDate";
import { LinesGrid, type ColKey } from "../../components/purchase/LinesGrid";
import { useEntryControl } from "../../lib/useEntryControl";
import { blankLine, dateErr, defaultDate, isBlankLine, lineFromDoc, lineToPayload, str, trimDec, validateLines, type LineRow } from "../../lib/purchaseForm";
import type { PurchaseScreenProps } from "./PurchaseOrderScreen";
import { useDocScreen, type DocConfig, type Errors } from "./useDocScreen";

export interface CForm {
  numberSeriesId: string; docNumber: string; challanDate: string; vendorGLId: string; subLedgerId: string; agentId: string; purchaseOrderId: string; vendorChallanNo: string; vendorChallanDate: string;
  transporterName: string; vehicleNo: string; lrNo: string; lrDate: string; remarks: string; lines: LineRow[];
}
export const OPTIONS = [{ value: "DRAFT", label: "Draft" }, { value: "CONFIRMED", label: "Confirmed" }];
const HELP: [string, string][] = [...COMMON_HELP];

// One Purchase Challan tab of the challan workspace: the workspace owns the list, the lookups and the tab strip.
export default function PurchaseChallanEntry(p: PurchaseScreenProps & EntryTabProps<CForm, PLookups> & { onCreateBill: (challanId: number) => void }) {
  const cfg = useMemo<DocConfig<CForm>>(() => ({
    kind: "challans", title: "Purchase Challan", singular: "Challan", statusOptions: OPTIONS,
    emptyForm: (lk) => ({
      numberSeriesId: "", docNumber: "", challanDate: defaultDate(lk.fiscalYears.find((y) => y.code === p.fyCode)), vendorGLId: "", subLedgerId: "", agentId: "", purchaseOrderId: "", vendorChallanNo: "", vendorChallanDate: "",
      transporterName: "", vehicleNo: "", lrNo: "", lrDate: "", remarks: "", lines: [blankLine()],
    }),
    toForm: (d: PDoc, lk) => {
      const prods = new Map(lk.products.map((x) => [String(x.id), x]));
      return {
        numberSeriesId: str(d.numberSeriesId), docNumber: str(d.challanNumber), challanDate: str(d.challanDate), vendorGLId: str(d.vendorGLId), subLedgerId: str(d.subLedgerId), agentId: str(d.agentId), purchaseOrderId: str(d.purchaseOrderId),
        vendorChallanNo: str(d.vendorChallanNo), vendorChallanDate: str(d.vendorChallanDate), transporterName: str(d.transporterName), vehicleNo: str(d.vehicleNo), lrNo: str(d.lrNo), lrDate: str(d.lrDate),
        remarks: str(d.remarks), lines: d.lines.length ? d.lines.map((l) => lineFromDoc(l, prods.get(str(l.productId)))) : [blankLine()],
      };
    },
    toPayload: (f, doc) => {
      const prods = new Map(lkRef.current!.products.map((x) => [String(x.id), x]));
      return {
        challanDate: f.challanDate, vendorGLId: Number(f.vendorGLId), subLedgerId: f.subLedgerId ? Number(f.subLedgerId) : null, agentId: f.agentId ? Number(f.agentId) : null,
        purchaseOrderId: f.purchaseOrderId ? Number(f.purchaseOrderId) : null, vendorChallanNo: f.vendorChallanNo.trim() || null, vendorChallanDate: f.vendorChallanDate || null,
        transporterName: f.transporterName.trim() || null, vehicleNo: f.vehicleNo.trim() || null, lrNo: f.lrNo.trim() || null, lrDate: f.lrDate || null, remarks: f.remarks.trim() || null,
        ...(doc ? { challanNumber: doc.challanNumber } : { challanNumber: f.docNumber.trim() || null, numberSeriesId: f.numberSeriesId ? Number(f.numberSeriesId) : null }),
        lines: f.lines.filter((l) => !isBlankLine(l)).map((l) => lineToPayload(l, prods.get(l.productId), "challan")),
      };
    },
    validate: (f, lk) => {
      const e: Errors = {};
      const vendor = lk.vendors.find((v) => String(v.id) === f.vendorGLId);
      e.challanDate = dateErr("Challan date", f.challanDate, true);
      if (!vendor) e.vendorGLId = "Pick the vendor.";
      else if (vendor.requiresSubLedger && !f.subLedgerId) e.subLedgerId = `${vendor.code} needs a sub ledger.`;
      e.vendorChallanDate = dateErr("Vendor challan date", f.vendorChallanDate);
      e.lrDate = dateErr("LR date", f.lrDate);
      Object.assign(e, validateLines(f.lines, new Map(lk.products.map((x) => [String(x.id), x])), { rate: "optional", tracking: true, units: new Map(lk.units.map((unit) => [unit.id, unit])) }));
      return e;
    },
    editable: (d) => !d.isConfirmed, deletable: (d) => !d.isConfirmed, label: (d) => d.challanNumber,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [p.fyCode]);
  const lkRef = useMemo(() => ({ current: null as ReturnType<typeof useDocScreen>["lookups"] }), []);
  const restored = useRef(p.hookSnapRef.current);
  const localDirty = useRef(false);
  const ec = useEntryControl(p.companyId, "PURCHASE_CHALLAN");
  const s = useDocScreen<CForm>(cfg, { companyId: p.companyId, branchId: p.branchId, fyCode: p.fyCode, userId: p.userId, calendar: p.calendar }, {
    setStatus: p.setStatus, dirtyRef: localDirty, externalMessage: p.externalMessage, hints: HINTS,
    sharedLookups: p.lookups, skipList: true, initialDocId: p.docId, initialForm: p.initialForm, restore: restored.current, snapshotRef: p.hookSnapRef,
    onNew: () => p.onNew(), onDeleted: () => p.onClose(p.tabId), onListChanged: p.onListChanged,
  });
  lkRef.current = s.lookups;
  useEffect(() => { p.onMeta(p.tabId, { title: s.doc ? String(s.doc.challanNumber) : "New challan", dirty: s.dirty, docId: s.doc?.id ?? p.docId ?? null }); }, [s.doc?.challanNumber, s.doc?.id, s.dirty, p.tabId]); // eslint-disable-line react-hooks/exhaustive-deps
  const f = s.form, lk = s.lookups, doc = s.doc, ro = s.readOnly;
  const products = useMemo(() => new Map((lk?.products ?? []).map((x) => [String(x.id), x])), [lk]);

  // approved orders that goods can be received against
  const [orders, setOrders] = useState<PListRow[]>([]);
  useEffect(() => {
    purchaseApi.list("orders", { companyId: p.companyId, branchId: p.branchId, fiscalYear: "", status: "APPROVED" }).then((r) => setOrders(r.rows)).catch((e: Error) => s.flash(e.message, "err", "Could not load approved orders"));
  }, [p.companyId, p.branchId, s.doc?.id, s.mode]);
  const orderOpts = useMemo<ComboOption[]>(() => {
    const list = orders.filter((o) => !f?.vendorGLId || String(o.vendorGLId) === f.vendorGLId || String(o.id) === f.purchaseOrderId);
    const o = list.map((x) => ({ value: String(x.id), label: `${x.orderNumber} — ${x.vendorName} (${x.orderDate})` }));
    if (f?.purchaseOrderId && doc?.orderNumber && !o.some((x) => x.value === f.purchaseOrderId)) o.push({ value: f.purchaseOrderId, label: String(doc.orderNumber) });
    return o;
  }, [orders, f?.vendorGLId, f?.purchaseOrderId, doc]);

  const pickOrder = async (id: string) => {
    if (!f || !lk) return;
    if (!id) return s.patch({ purchaseOrderId: "" });
    try {
      const o = await purchaseApi.get("orders", Number(id), p.companyId);
      const prods = new Map(lk.products.map((x) => [String(x.id), x]));
      const lines = o.lines.filter((l) => Number(l.pendingToReceive) > 0).map((l) => ({
        ...lineFromDoc({ ...l, qty: l.pendingToReceive, purchaseOrderLineId: l.id, orderLineNumber: l.lineNumber, altQty: null, altUnitId: null, locationId: null }, prods.get(str(l.productId))),
        locationId: prods.get(str(l.productId))?.type === "STOCK" && prods.get(str(l.productId))?.defaultLocationId ? String(prods.get(str(l.productId))!.defaultLocationId) : "",
        qty: trimDec(l.pendingToReceive),
      }));
      s.patch({ purchaseOrderId: id, vendorGLId: str(o.vendorGLId), subLedgerId: str(o.subLedgerId), agentId: str(o.agentId), lines: lines.length ? lines : [blankLine()] });
      s.clearError("vendorGLId", "subLedgerId");
      s.flash(lines.length ? `Filled ${lines.length} line(s) with what is still to be received on ${o.orderNumber}` : `${o.orderNumber} has nothing left to receive`, lines.length ? "info" : "warn");
    } catch (e) { s.flash((e as Error).message, "err"); }
  };

  const confirmed = !!doc?.isConfirmed;
  const actions = doc && (
    <>
      {!confirmed && <FooterIconButton primary icon={CheckCheck} label="Confirm" onClick={() => s.run({ action: "confirm", title: "Confirm challan?", body: <>Confirm <b className="font-mono">{doc.challanNumber}</b>? Stock is received and the challan can no longer be edited or deleted.</>, button: "Confirm", done: (d) => `Confirmed ${d.challanNumber}` })} />}
      {confirmed && <FooterIconButton primary icon={FileText} label="Create bill" onClick={() => p.onCreateBill(doc.id)} />}
    </>
  );

  const shell = useEntryShell({ storageKey: "challan.purchase", docId: doc?.id, errors: s.errors, partyField: "vendorGLId" });
  const productInfo = useProductInfo(p.companyId, p.branchId, f?.lines[shell.focusLine]?.productId ?? "");
  const { vendor, vendors, subs, agents } = useVendorOptions(lk ?? EMPTY_LOOKUPS, f?.vendorGLId ?? "");
  if (!f || !lk) return <section data-purchase-document className="grid min-h-0 flex-1 place-items-center text-slate-500">Loading…</section>;
  const headerDone = Object.entries(cfg.validate(f, lk)).every(([key, message]) => !message || /^L\./.test(key) || key === "lines");
  const fmtDate = (v: string) => (v ? (p.calendar === "BS" ? adToBs(v) ?? v : v) : "—");
  const qtyTotal = f.lines.filter((l) => !isBlankLine(l)).reduce((a, l) => a + (Number(l.qty) || 0), 0);
  return (
    <>
      <EntryFrame shell={shell} partyLabel="Vendor" partyName={vendor?.name}
        notice={confirmed && <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[12px] text-amber-800">A confirmed challan is final. To correct it, raise a corrected bill instead.</p>}
        onFormKeyDown={(e) => shell.formKeyDown(e, { headerDone, ro })}
        summary={<HeaderSummary shell={shell} items={[vendor?.name ?? "Vendor", `Challan ${doc ? String(doc.challanNumber) : f.docNumber || "—"}`, fmtDate(f.challanDate), ...(f.vendorChallanNo ? [`Vendor challan ${f.vendorChallanNo}`] : [])]} />}
        header={<WideHeader>
          <HField label="Challan No" span={2}><NumberField bare label="Challan No" documentType="PURCHASE_CHALLAN" companyId={p.companyId} branchId={p.branchId} fyCode={p.fyCode} userId={p.userId} existingNumber={doc ? String(doc.challanNumber) : undefined} readOnly={ro} seriesId={f.numberSeriesId} number={f.docNumber} onChange={(c) => s.patch(c)} /></HField>
          <HField label="Challan Date" span={2} error={s.err("challanDate")}><DateCell name="challanDate" label="Challan Date" value={f.challanDate} onChange={(v) => { s.patch({ challanDate: v }); s.clearError("challanDate"); }} calendar={p.calendar} readOnly={ro} error={s.err("challanDate")} /></HField>
          <HField label="Against Order" span={3} error={s.err("purchaseOrderId")}><Combobox fieldName="purchaseOrderId" placeholder="Approved order (optional)" value={f.purchaseOrderId} hasError={!!s.err("purchaseOrderId")} options={orderOpts} disabled={ro} onChange={(v) => void pickOrder(v)} onCommit={(el, dir) => focusStep(el, dir)} /></HField>
          {ec("vendorChallan").show && <>
            <HField label="Vendor Challan No" span={2} required={ec("vendorChallan").mandatory} error={s.err("vendorChallanNo")}><TextInput name="vendorChallanNo" label="Vendor Challan No" value={f.vendorChallanNo} onChange={(v) => s.patch({ vendorChallanNo: v })} readOnly={ro} error={s.err("vendorChallanNo")} /></HField>
            <HField label="Vendor Challan Date" span={2} error={s.err("vendorChallanDate")}><DateCell name="vendorChallanDate" label="Vendor Challan Date" value={f.vendorChallanDate} onChange={(v) => { s.patch({ vendorChallanDate: v }); s.clearError("vendorChallanDate"); }} calendar={p.calendar} readOnly={ro} error={s.err("vendorChallanDate")} /></HField>
          </>}
          <HField label="Vendor" span={4} required error={s.err("vendorGLId")}><VendorPicker vendors={vendors} vendorGLId={f.vendorGLId} readOnly={ro} lockVendor={!!f.purchaseOrderId} contextKey={String(p.companyId)} onChange={(c) => { s.patch(c); s.clearError("vendorGLId", "subLedgerId"); }} /></HField>
          <HField label={vendor?.requiresSubLedger ? "Sub Ledger" : "Sub Ledger (not needed)"} span={3} required={!!vendor?.requiresSubLedger} error={s.err("subLedgerId")}><SubLedgerPicker subs={subs} requiresSubLedger={!!vendor?.requiresSubLedger} vendorGLId={f.vendorGLId} subLedgerId={f.subLedgerId} readOnly={ro} contextKey={String(p.companyId)} onChange={(c) => s.patch(c)} /></HField>
          {ec("agent").show && <HField label="Agent" span={2} required={ec("agent").mandatory} error={s.err("agentId")}><AgentPicker agents={agents} agentId={f.agentId} readOnly={ro} contextKey={String(p.companyId)} onChange={(c) => s.patch(c)} /></HField>}
          {ec("transport").show && <>
            <HField label="Transporter" span={2} error={s.err("transporterName")}><TextInput name="transporterName" label="Transporter" value={f.transporterName} onChange={(v) => s.patch({ transporterName: v })} readOnly={ro} error={s.err("transporterName")} /></HField>
            <HField label="Vehicle No" span={2} error={s.err("vehicleNo")}><TextInput name="vehicleNo" label="Vehicle No" value={f.vehicleNo} onChange={(v) => s.patch({ vehicleNo: v })} readOnly={ro} error={s.err("vehicleNo")} /></HField>
            <HField label="LR No" span={2} error={s.err("lrNo")}><TextInput name="lrNo" label="LR No" value={f.lrNo} onChange={(v) => s.patch({ lrNo: v })} readOnly={ro} error={s.err("lrNo")} /></HField>
            <HField label="LR Date" span={2} error={s.err("lrDate")}><DateCell name="lrDate" label="LR Date" value={f.lrDate} onChange={(v) => { s.patch({ lrDate: v }); s.clearError("lrDate"); }} calendar={p.calendar} readOnly={ro} error={s.err("lrDate")} /></HField>
          </>}
        </WideHeader>}
        lines={<LinesGrid fill kind="challan" lines={f.lines} onChange={(lines) => s.patch({ lines })} lookups={lk} products={products} readOnly={ro} errors={s.errors} calendar={p.calendar} clearError={s.clearError} contextKey={String(p.companyId)} lockProducts hideCols={(ec("lineMore").show ? [] : ["more"]) as ColKey[]} />}
        below={<div className="shrink-0">
          {ec("remarks").show && <RemarksTable required={ec("remarks").mandatory} value={f.remarks} onChange={(v) => s.patch({ remarks: v })} readOnly={ro} companyId={p.companyId} error={s.err("remarks")} />}
          {ro && doc && doc.lines.length > 0 && <p className="px-3 py-1 text-[12px] text-slate-600">Billed so far: {doc.lines.map((l) => `line ${l.lineNumber}: ${l.billed} of ${l.qty}`).join(" · ")}</p>}
          {doc && doc.bills.length > 0 && <p className="px-3 py-1 text-[12px] text-slate-600">Bills: {doc.bills.map((b: any) => `${b.invoiceNumber}${b.isPosted ? "" : " (draft)"}`).join(", ")}</p>}
        </div>}
        partyPanel={<div className="space-y-0.5 px-2 py-1.5 text-[12px]">
          {vendor ? <><div className="truncate font-semibold text-ink" title={vendor.name}>{vendor.name}</div>
            {vendor.paymentTermDays != null && <div className="flex justify-between text-slate-600"><span>Payment terms</span><span>{vendor.paymentTermDays} days</span></div>}
            {vendor.creditLimit && <div className="flex justify-between text-slate-600"><span>Credit limit</span><span className="tabular-nums">{money(vendor.creditLimit)}</span></div>}</>
            : <p className="text-slate-500">Choose a vendor.</p>}
        </div>}
        stockPanel={<ProductInfoPanel lookups={lk} productId={f.lines[shell.focusLine]?.productId ?? ""} info={productInfo} calendar={p.calendar} currentRate={f.lines[shell.focusLine]?.rate ?? ""} />}
        ledger={<VendorLedgerPeek companyId={p.companyId} branchId={p.branchId} branchName={p.branchName} fiscalYear={lk.fiscalYears.find((y) => y.startDate <= f.challanDate && f.challanDate <= y.endDate)?.code ?? p.fyCode} date={f.challanDate} vendorGLId={f.vendorGLId} subLedgerId={f.subLedgerId} calendar={p.calendar} />}
        footerMain={<CountStrip items={[["Lines", f.lines.filter((l) => !isBlankLine(l)).length], ["Total qty", qtyTotal], ["Status", confirmed ? "Confirmed" : "Draft"]]} />}
        footerButtons={<EntryButtons s={s} doc={doc} ro={ro} canEdit={!!doc && cfg.editable(doc)} canDelete={!!doc && cfg.deletable(doc)} onNew={() => p.onNew()} onClose={p.onClose} tabId={p.tabId} actions={actions} />} />
      {s.dialog && <Dialog spec={s.dialog} onClose={() => s.setDialog(null)} />}
      {s.help && <ShortcutsOverlay onClose={() => s.setHelp(false)} shortcuts={HELP} />}
    </>
  );
}
