import { useEffect, useMemo, useRef } from "react";
import { CheckCheck, FileText } from "lucide-react";
import { FooterIconButton } from "../../components/FooterIconButton";
import { salesChallanApi, type PDoc, type PLookups } from "../../api";
import type { EntryTabProps } from "../../components/purchase/DocWorkspace";
import { COMMON_HELP, HINTS, money } from "../../components/purchase/Bits";
import { DateCell, RemarksTable, TextInput } from "../../components/purchase/BillTables";
import { AgentPicker, SubLedgerPicker } from "../../components/purchase/HeadFields";
import { CountStrip, CustomerPicker, EMPTY_LOOKUPS, useCustomerOptions, EntryButtons, EntryFrame, HField, HeaderSummary, WideHeader, useEntryShell } from "../../components/purchase/EntryShell";
import { ProductInfoPanel, useProductInfo } from "../../components/purchase/ProductInfo";
import { VendorLedgerPeek } from "../../components/purchase/VendorLedgerPeek";
import { Dialog } from "../../components/Dialog";
import { ShortcutsOverlay } from "../../components/ShortcutsOverlay";
import { adToBs } from "../../lib/nepaliDate";
import { LinesGrid, type ColKey } from "../../components/purchase/LinesGrid";
import { useEntryControl } from "../../lib/useEntryControl";
import { NumberField } from "../../components/purchase/NumberField";
import { blankLine, dateErr, defaultDate, isBlankLine, lineFromDoc, lineToPayload, str, validateLines, type LineRow } from "../../lib/purchaseForm";
import { useDocScreen, type DocApi, type DocConfig, type Errors } from "../purchase/useDocScreen";
import { toPLookups, type SalesScreenProps } from "./SalesInvoiceScreen";

export interface CForm {
  numberSeriesId: string; docNumber: string; challanDate: string; customerGLId: string; subLedgerId: string; agentId: string;
  transporterName: string; vehicleNo: string; lrNo: string; lrDate: string; remarks: string; lines: LineRow[];
}
export const CHALLAN_OPTIONS = [{ value: "DRAFT", label: "Draft" }, { value: "CONFIRMED", label: "Confirmed" }];
const HELP: [string, string][] = [
  ...COMMON_HELP.filter(([k]) => k !== "Alt+4"),
  ["Confirm (button)", "The goods leave: stock is taken out of the location and batch on each line. A confirmed challan is final."],
  ["Create Invoice (button)", "Opens a sales invoice for what is still unbilled on this challan; stock is not taken out a second time."],
];

export const salesChallanDocApi = (companyId: number, branchId: number, userId: number): DocApi => ({
  lookups: async () => toPLookups(await salesChallanApi.lookups({ companyId, branchId, userId })),
  list: (p) => salesChallanApi.list(p) as any,
  get: (id, c) => salesChallanApi.get(id, c) as unknown as Promise<PDoc>,
  create: (b) => salesChallanApi.create(b) as any,
  update: (id, c, b) => salesChallanApi.update(id, c, b) as any,
  remove: (id, c, u) => salesChallanApi.remove(id, c, u ?? userId),
  action: (id, c) => salesChallanApi.confirm(id, c, userId) as any,
});

// One Sales Challan tab of the challan workspace: the workspace owns the list, the lookups and the tab strip.
export default function SalesChallanEntry(p: SalesScreenProps & EntryTabProps<CForm, PLookups> & { onCreateInvoice: (challanId: number) => void }) {
  const api = useMemo(() => salesChallanDocApi(p.companyId, p.branchId, p.userId), [p.companyId, p.branchId, p.userId]);
  const lkRef = useMemo(() => ({ current: null as ReturnType<typeof useDocScreen>["lookups"] }), []);
  const cfg = useMemo<DocConfig<CForm>>(() => ({
    kind: "sales-invoice", api, title: "Sales Challan", singular: "Challan", statusOptions: CHALLAN_OPTIONS,
    emptyForm: (lk) => ({
      numberSeriesId: "", docNumber: "", challanDate: defaultDate(lk.fiscalYears.find((y) => y.code === p.fyCode)), customerGLId: "", subLedgerId: "", agentId: "",
      transporterName: "", vehicleNo: "", lrNo: "", lrDate: "", remarks: "", lines: [blankLine()],
    }),
    toForm: (d: PDoc, lk) => {
      const prods = new Map(lk.products.map((x) => [String(x.id), x]));
      return {
        numberSeriesId: str(d.numberSeriesId), docNumber: str(d.challanNumber), challanDate: str(d.challanDate), customerGLId: str(d.customerGLId), subLedgerId: str(d.subLedgerId), agentId: str(d.agentId),
        transporterName: str(d.transporterName), vehicleNo: str(d.vehicleNo), lrNo: str(d.lrNo), lrDate: str(d.lrDate), remarks: str(d.remarks),
        lines: d.lines.length ? d.lines.map((l) => lineFromDoc(l, prods.get(str(l.productId)))) : [blankLine()],
      };
    },
    toPayload: (f, doc) => {
      const prods = new Map(lkRef.current!.products.map((x) => [String(x.id), x]));
      return {
        challanDate: f.challanDate, fiscalYear: p.fyCode, customerGLId: Number(f.customerGLId), subLedgerId: f.subLedgerId ? Number(f.subLedgerId) : null, agentId: f.agentId ? Number(f.agentId) : null,
        transporterName: f.transporterName.trim() || null, vehicleNo: f.vehicleNo.trim() || null, lrNo: f.lrNo.trim() || null, lrDate: f.lrDate || null, remarks: f.remarks.trim() || null,
        ...(doc ? { challanNumber: doc.challanNumber, numberSeriesId: doc.numberSeriesId ?? null } : { challanNumber: f.docNumber.trim() || null, numberSeriesId: f.numberSeriesId ? Number(f.numberSeriesId) : null }),
        lines: f.lines.filter((l) => !isBlankLine(l)).map((l) => { const row = lineToPayload(l, prods.get(l.productId), "sales"); delete (row as any).challanLineId; return row; }),
      };
    },
    validate: (f, lk) => {
      const e: Errors = {};
      const customer = lk.vendors.find((v) => String(v.id) === f.customerGLId);
      e.challanDate = dateErr("Challan date", f.challanDate, true);
      if (!customer) e.customerGLId = "Pick the customer.";
      else if (customer.requiresSubLedger && !f.subLedgerId) e.subLedgerId = `${customer.code} needs a sub ledger.`;
      e.lrDate = dateErr("LR date", f.lrDate);
      const prods = new Map(lk.products.map((x) => [String(x.id), x]));
      Object.assign(e, validateLines(f.lines, prods, { rate: "optional", tracking: true, units: new Map(lk.units.map((unit) => [unit.id, unit])) }));
      if (!e.lines && f.lines.some((l) => l.productId && prods.get(l.productId)?.type !== "STOCK")) e.lines = "A challan carries stock items only.";
      return e;
    },
    editable: (d) => !d.isConfirmed, deletable: (d) => !d.isConfirmed, label: (d) => d.challanNumber,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [p.fyCode, api]);
  const restored = useRef(p.hookSnapRef.current);
  const localDirty = useRef(false);
  const ec = useEntryControl(p.companyId, "SALES_CHALLAN");
  const s = useDocScreen<CForm>(cfg, { companyId: p.companyId, branchId: p.branchId, fyCode: p.fyCode, userId: p.userId, calendar: p.calendar }, {
    setStatus: p.setStatus, dirtyRef: localDirty, externalMessage: p.externalMessage, hints: HINTS,
    sharedLookups: p.lookups, skipList: true, initialDocId: p.docId, initialForm: p.initialForm, restore: restored.current, snapshotRef: p.hookSnapRef,
    onNew: () => p.onNew(), onDeleted: () => p.onClose(p.tabId), onListChanged: p.onListChanged,
  });
  lkRef.current = s.lookups;
  useEffect(() => { p.onMeta(p.tabId, { title: s.doc ? String(s.doc.challanNumber) : "New challan", dirty: s.dirty, docId: s.doc?.id ?? p.docId ?? null }); }, [s.doc?.challanNumber, s.doc?.id, s.dirty, p.tabId]); // eslint-disable-line react-hooks/exhaustive-deps
  const f = s.form, lk = s.lookups, doc = s.doc, ro = s.readOnly;
  const products = useMemo(() => new Map((lk?.products ?? []).map((x) => [String(x.id), x])), [lk]);
  // a challan carries stock items only
  const stockLookups = useMemo(() => (lk ? { ...lk, products: lk.products.filter((x) => x.type === "STOCK") } : lk), [lk]);

  const confirmed = !!doc?.isConfirmed;
  const actions = doc && (
    <>
      {!confirmed && <FooterIconButton primary icon={CheckCheck} label="Confirm" onClick={() => s.run({ action: "confirm", title: "Confirm challan?", body: <>Confirm <b className="font-mono">{doc.challanNumber}</b>? The goods leave stock and the challan can no longer be edited or deleted.</>, button: "Confirm", done: (d) => `Confirmed ${d.challanNumber}` })} />}
      {confirmed && <FooterIconButton primary icon={FileText} label="Create invoice" onClick={() => p.onCreateInvoice(doc.id)} />}
    </>
  );

  const shell = useEntryShell({ storageKey: "challan.sales", docId: doc?.id, errors: s.errors, partyField: "customerGLId" });
  const productInfo = useProductInfo(p.companyId, p.branchId, f?.lines[shell.focusLine]?.productId ?? "");
  const { customer, customers: customerOpts, subs, agents } = useCustomerOptions(lk ?? EMPTY_LOOKUPS, f?.customerGLId ?? "");
  if (!f || !lk || !stockLookups) return <section data-purchase-document className="grid min-h-0 flex-1 place-items-center text-slate-500">Loading…</section>;
  const headerDone = Object.entries(cfg.validate(f, lk)).every(([key, message]) => !message || /^L\./.test(key) || key === "lines");
  const fmtDate = (v: string) => (v ? (p.calendar === "BS" ? adToBs(v) ?? v : v) : "—");
  const qtyTotal = f.lines.filter((l) => !isBlankLine(l)).reduce((a, l) => a + (Number(l.qty) || 0), 0);
  return (
    <>
      <EntryFrame shell={shell} partyLabel="Customer" partyName={customer?.name}
        notice={confirmed && <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[12px] text-amber-800">A confirmed challan is final: the goods have left. Bill it with an invoice.</p>}
        onFormKeyDown={(e) => shell.formKeyDown(e, { headerDone, ro })}
        summary={<HeaderSummary shell={shell} items={[customer?.name ?? "Customer", `Challan ${doc ? String(doc.challanNumber) : f.docNumber || "—"}`, fmtDate(f.challanDate)]} />}
        header={<WideHeader>
          <HField label="Challan No" span={2}><NumberField bare label="Challan No" documentType="SALES_CHALLAN" companyId={p.companyId} branchId={p.branchId} fyCode={p.fyCode} userId={p.userId} existingNumber={doc ? String(doc.challanNumber) : undefined} readOnly={ro} seriesId={f.numberSeriesId} number={f.docNumber} onChange={(c) => s.patch(c)} /></HField>
          <HField label="Challan Date" span={2} error={s.err("challanDate")}><DateCell name="challanDate" label="Challan Date" value={f.challanDate} onChange={(v) => { s.patch({ challanDate: v }); s.clearError("challanDate"); }} calendar={p.calendar} readOnly={ro} error={s.err("challanDate")} /></HField>
          <HField label="Customer" span={4} required error={s.err("customerGLId")}><CustomerPicker customers={customerOpts} value={f.customerGLId} readOnly={ro} contextKey={String(p.companyId)} onChange={(v) => { s.patch({ customerGLId: v, subLedgerId: "" }); s.clearError("customerGLId", "subLedgerId"); }} /></HField>
          <HField label={customer?.requiresSubLedger ? "Sub Ledger" : "Sub Ledger (not needed)"} span={2} required={!!customer?.requiresSubLedger} error={s.err("subLedgerId")}><SubLedgerPicker subs={subs} requiresSubLedger={!!customer?.requiresSubLedger} vendorGLId={f.customerGLId} subLedgerId={f.subLedgerId} readOnly={ro} contextKey={String(p.companyId)} onChange={(c) => s.patch(c)} /></HField>
          {ec("agent").show && <HField label="Salesperson" span={2} required={ec("agent").mandatory} error={s.err("agentId")}><AgentPicker agents={agents} agentId={f.agentId} readOnly={ro} contextKey={String(p.companyId)} onChange={(c) => s.patch(c)} /></HField>}
          {ec("transport").show && <>
            <HField label="Transporter" span={2} error={s.err("transporterName")}><TextInput name="transporterName" label="Transporter" value={f.transporterName} onChange={(v) => s.patch({ transporterName: v })} readOnly={ro} error={s.err("transporterName")} /></HField>
            <HField label="Vehicle No" span={2} error={s.err("vehicleNo")}><TextInput name="vehicleNo" label="Vehicle No" value={f.vehicleNo} onChange={(v) => s.patch({ vehicleNo: v })} readOnly={ro} error={s.err("vehicleNo")} /></HField>
            <HField label="LR No" span={2} error={s.err("lrNo")}><TextInput name="lrNo" label="LR No" value={f.lrNo} onChange={(v) => s.patch({ lrNo: v })} readOnly={ro} error={s.err("lrNo")} /></HField>
            <HField label="LR Date" span={2} error={s.err("lrDate")}><DateCell name="lrDate" label="LR Date" value={f.lrDate} onChange={(v) => { s.patch({ lrDate: v }); s.clearError("lrDate"); }} calendar={p.calendar} readOnly={ro} error={s.err("lrDate")} /></HField>
          </>}
        </WideHeader>}
        lines={<LinesGrid fill kind="sales" lines={f.lines} onChange={(lines) => s.patch({ lines })} lookups={stockLookups} products={products} readOnly={ro} errors={s.errors} calendar={p.calendar} clearError={s.clearError} contextKey={String(p.companyId)} hideCols={(ec("lineMore").show ? [] : ["more"]) as ColKey[]} />}
        below={<div className="shrink-0">
          {ec("remarks").show && <RemarksTable required={ec("remarks").mandatory} value={f.remarks} onChange={(v) => s.patch({ remarks: v })} readOnly={ro} companyId={p.companyId} error={s.err("remarks")} />}
          {ro && doc && doc.lines.length > 0 && <p className="px-3 py-1 text-[12px] text-slate-600">Billed so far: {doc.lines.map((l: any) => `line ${l.lineNumber}: ${Number(l.billedQty)} of ${Number(l.qty)}`).join(" · ")}</p>}
        </div>}
        partyPanel={<div className="space-y-0.5 px-2 py-1.5 text-[12px]">
          {customer ? <><div className="truncate font-semibold text-ink" title={customer.name}>{customer.name}</div>
            {customer.paymentTermDays != null && <div className="flex justify-between text-slate-600"><span>Credit days</span><span>{customer.paymentTermDays} days</span></div>}
            {customer.creditLimit && <div className="flex justify-between text-slate-600"><span>Credit limit</span><span className="tabular-nums">{money(customer.creditLimit)}</span></div>}</>
            : <p className="text-slate-500">Choose a customer.</p>}
        </div>}
        stockPanel={<ProductInfoPanel lookups={lk} productId={f.lines[shell.focusLine]?.productId ?? ""} info={productInfo} calendar={p.calendar} currentRate={f.lines[shell.focusLine]?.rate ?? ""} />}
        ledger={<VendorLedgerPeek companyId={p.companyId} branchId={p.branchId} branchName={p.branchName} fiscalYear={lk.fiscalYears.find((y) => y.startDate <= f.challanDate && f.challanDate <= y.endDate)?.code ?? p.fyCode} date={f.challanDate} vendorGLId={f.customerGLId} subLedgerId={f.subLedgerId} calendar={p.calendar} />}
        footerMain={<CountStrip items={[["Lines", f.lines.filter((l) => !isBlankLine(l)).length], ["Total qty", qtyTotal], ["Status", confirmed ? "Confirmed" : "Draft"]]} />}
        footerButtons={<EntryButtons s={s} doc={doc} ro={ro} canEdit={!!doc && cfg.editable(doc)} canDelete={!!doc && cfg.deletable(doc)} onNew={() => p.onNew()} onClose={p.onClose} tabId={p.tabId} actions={actions} />} />
      {s.dialog && <Dialog spec={s.dialog} onClose={() => s.setDialog(null)} />}
      {s.help && <ShortcutsOverlay onClose={() => s.setHelp(false)} shortcuts={HELP} />}
    </>
  );
}
