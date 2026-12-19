import { NumberField } from "../../components/purchase/NumberField";
import type { OpenRequest } from "../../lib/openRequest";
import { useEffect, useMemo, useRef, type MutableRefObject } from "react";
import { Check, Lock, Ban } from "lucide-react";
import { FooterIconButton } from "../../components/FooterIconButton";
import type { PDoc, PLookups } from "../../api";
import type { EntryTabProps } from "../../components/purchase/DocWorkspace";
import { COMMON_HELP, HINTS, money } from "../../components/purchase/Bits";
import { DateCell, RemarksTable, TextInput } from "../../components/purchase/BillTables";
import { AgentPicker, SubLedgerPicker, VendorPicker, useVendorOptions } from "../../components/purchase/HeadFields";
import { CountStrip, EMPTY_LOOKUPS, EntryButtons, EntryFrame, HField, HeaderSummary, WideHeader, useEntryShell } from "../../components/purchase/EntryShell";
import { ProductInfoPanel, useProductInfo } from "../../components/purchase/ProductInfo";
import { VendorLedgerPeek } from "../../components/purchase/VendorLedgerPeek";
import { Dialog } from "../../components/Dialog";
import { ShortcutsOverlay } from "../../components/ShortcutsOverlay";
import { adToBs } from "../../lib/nepaliDate";
import { LinesGrid, TermsGrid } from "../../components/purchase/LinesGrid";
import {
  alwaysShowTerms, blankLine, dateErr, dateOrderErr, defaultDate, isBlankLine, isBlankTerm, lineFromDoc, lineToPayload, str, termFromDoc, termToPayload, validateLines, validateTerms,
  type LineRow, type TermRow,
} from "../../lib/purchaseForm";
import type { StatusInfo } from "../../types";
import { useDocScreen, type DocConfig, type Errors } from "./useDocScreen";

export interface PurchaseScreenProps {
  companyId: number; branchId: number; userId: number; branchName: string; fyCode: string; calendar: "BS" | "AD";
  setStatus: (s: StatusInfo) => void; dirtyRef: MutableRefObject<boolean>; externalMessage: { text: string; n: number } | null;
  openRequest?: OpenRequest | null;
  onOpenBill?: (id: number) => void;
  onOpenAssessment?: (id: number) => void;
}

export interface OForm {
  numberSeriesId: string; docNumber: string; orderDate: string; vendorGLId: string; subLedgerId: string; agentId: string; vendorRefNo: string; vendorRefDate: string; expectedDate: string; remarks: string;
  lines: LineRow[]; terms: TermRow[];
}
export const STATUS_TONE: Record<string, "slate" | "green" | "amber" | "red"> = { DRAFT: "slate", APPROVED: "green", CLOSED: "amber", CANCELLED: "red" };
export const OPTIONS = [{ value: "DRAFT", label: "Draft" }, { value: "APPROVED", label: "Approved" }, { value: "CLOSED", label: "Closed" }, { value: "CANCELLED", label: "Cancelled" }];
const HELP: [string, string][] = [...COMMON_HELP];

// One Purchase Order tab of the order workspace: the workspace owns the list, the lookups and the tab strip.
export default function PurchaseOrderEntry(p: PurchaseScreenProps & EntryTabProps<OForm, PLookups>) {
  const cfg = useMemo<DocConfig<OForm>>(() => ({
    kind: "orders", title: "Purchase Order", singular: "Order", statusOptions: OPTIONS,
    emptyForm: (lk) => ({
      numberSeriesId: "", docNumber: "", orderDate: defaultDate(lk.fiscalYears.find((y) => y.code === p.fyCode)), vendorGLId: "", subLedgerId: "", agentId: "", vendorRefNo: "", vendorRefDate: "", expectedDate: "", remarks: "",
      lines: [blankLine()], terms: alwaysShowTerms(lk.terms),
    }),
    toForm: (d: PDoc, lk) => {
      const prods = new Map(lk.products.map((x) => [String(x.id), x]));
      return {
        numberSeriesId: str(d.numberSeriesId), docNumber: str(d.orderNumber), orderDate: str(d.orderDate), vendorGLId: str(d.vendorGLId), subLedgerId: str(d.subLedgerId), agentId: str(d.agentId), vendorRefNo: str(d.vendorRefNo), vendorRefDate: str(d.vendorRefDate),
        expectedDate: str(d.expectedDate), remarks: str(d.remarks),
        lines: d.lines.length ? d.lines.map((l) => lineFromDoc(l, prods.get(str(l.productId)))) : [blankLine()], terms: (d.terms ?? []).map(termFromDoc),
      };
    },
    toPayload: (f, doc) => {
      const prods = new Map(lookupsRef.current!.products.map((x) => [String(x.id), x]));
      const masters = new Map(lookupsRef.current!.terms.map((x) => [String(x.id), x]));
      return {
        orderDate: f.orderDate, vendorGLId: Number(f.vendorGLId), subLedgerId: f.subLedgerId ? Number(f.subLedgerId) : null, agentId: f.agentId ? Number(f.agentId) : null,
        vendorRefNo: f.vendorRefNo.trim() || null, vendorRefDate: f.vendorRefDate || null, expectedDate: f.expectedDate || null, remarks: f.remarks.trim() || null,
        ...(doc ? { orderNumber: doc.orderNumber } : { orderNumber: f.docNumber.trim() || null, numberSeriesId: f.numberSeriesId ? Number(f.numberSeriesId) : null }),
        lines: f.lines.filter((l) => !isBlankLine(l)).map((l) => lineToPayload(l, prods.get(l.productId), "order")),
        terms: f.terms.filter((t) => !isBlankTerm(t)).map((t) => termToPayload(t, masters.get(t.termId))),
      };
    },
    validate: (f, lk) => {
      const e: Errors = {};
      const vendor = lk.vendors.find((v) => String(v.id) === f.vendorGLId);
      e.orderDate = dateErr("Order date", f.orderDate, true);
      if (!vendor) e.vendorGLId = "Pick the vendor.";
      else if (vendor.requiresSubLedger && !f.subLedgerId) e.subLedgerId = `${vendor.code} needs a sub ledger.`;
      e.vendorRefDate = dateErr("Vendor reference date", f.vendorRefDate);
      e.expectedDate = dateErr("Expected date", f.expectedDate);
      if (!e.orderDate && !e.expectedDate) e.expectedDate = dateOrderErr(f.orderDate, f.expectedDate, "Expected date cannot be before the order date.");
      const prods = new Map(lk.products.map((x) => [String(x.id), x]));
      const lineErrors = validateLines(f.lines, prods, { rate: "optional", tracking: false, units: new Map(lk.units.map((unit) => [unit.id, unit])) });
      f.lines.forEach((line, i) => {
        const message = dateOrderErr(f.orderDate, line.expectedDate, `Line ${i + 1}: expected date cannot be before the order date.`);
        if (message && !lineErrors[`L.${i}.xd`]) lineErrors[`L.${i}.xd`] = message;
      });
      Object.assign(e, lineErrors, validateTerms(f.terms, new Map(lk.terms.map((x) => [String(x.id), x])), f.lines.filter((l) => !isBlankLine(l)).length));
      return e;
    },
    editable: (d) => d.status === "DRAFT", deletable: (d) => d.status === "DRAFT", label: (d) => d.orderNumber,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [p.fyCode]);
  const lookupsRef = useMemo(() => ({ current: null as ReturnType<typeof useDocScreen>["lookups"] }), []);

  const restored = useRef(p.hookSnapRef.current);
  const localDirty = useRef(false);
  const s = useDocScreen<OForm>(cfg, { companyId: p.companyId, branchId: p.branchId, fyCode: p.fyCode, userId: p.userId, calendar: p.calendar }, {
    setStatus: p.setStatus, dirtyRef: localDirty, externalMessage: p.externalMessage, hints: HINTS,
    sharedLookups: p.lookups, skipList: true, initialDocId: p.docId, initialForm: p.initialForm, restore: restored.current, snapshotRef: p.hookSnapRef,
    onNew: () => p.onNew(), onDeleted: () => p.onClose(p.tabId), onListChanged: p.onListChanged,
  });
  lookupsRef.current = s.lookups;
  useEffect(() => { p.onMeta(p.tabId, { title: s.doc ? String(s.doc.orderNumber) : "New order", dirty: s.dirty, docId: s.doc?.id ?? p.docId ?? null }); }, [s.doc?.orderNumber, s.doc?.id, s.dirty, p.tabId]); // eslint-disable-line react-hooks/exhaustive-deps
  const f = s.form, lk = s.lookups, doc = s.doc, ro = s.readOnly;
  const expectedDateOrderError = f ? dateOrderErr(f.orderDate, f.expectedDate, "Expected date cannot be before the order date.") : undefined;
  const products = useMemo(() => new Map((lk?.products ?? []).map((x) => [String(x.id), x])), [lk]);
  const masters = useMemo(() => new Map((lk?.terms ?? []).map((x) => [String(x.id), x])), [lk]);
  const status = doc?.status as string | undefined;

  const actions = doc && (
    <>
      {status === "DRAFT" && <FooterIconButton icon={Check} label="Approve" onClick={() => s.run({ action: "approve", title: "Approve order?", body: <>Approve <b className="font-mono">{doc.orderNumber}</b>? It can no longer be edited, and challans and bills can be raised against it.</>, button: "Approve", done: (d) => `Approved ${d.orderNumber}` })} />}
      {status === "APPROVED" && <FooterIconButton icon={Lock} label="Close order" onClick={() => s.run({ action: "close", title: "Close order?", body: <>Close <b className="font-mono">{doc.orderNumber}</b>? Nothing more can be received or billed against it.</>, button: "Close order", done: (d) => `Closed ${d.orderNumber}` })} />}
      {(status === "DRAFT" || status === "APPROVED") && <FooterIconButton icon={Ban} label="Cancel order" onClick={() => s.run({ action: "cancel", title: "Cancel order?", body: <>Cancel <b className="font-mono">{doc.orderNumber}</b>? This cannot be undone.</>, button: "Cancel order", danger: true, done: (d) => `Cancelled ${d.orderNumber}` })} />}
    </>
  );

  const shell = useEntryShell({ storageKey: "order.purchase", docId: doc?.id, errors: s.errors, partyField: "vendorGLId" });
  const productInfo = useProductInfo(p.companyId, p.branchId, f?.lines[shell.focusLine]?.productId ?? "");
  const { vendor, vendors, subs, agents } = useVendorOptions(lk ?? EMPTY_LOOKUPS, f?.vendorGLId ?? "");
  if (!f || !lk) return <section data-purchase-document className="grid min-h-0 flex-1 place-items-center text-slate-500">Loading…</section>;
  const headerDone = Object.entries(cfg.validate(f, lk)).every(([key, message]) => !message || /^(L\.|T\.)/.test(key) || key === "lines" || key === "terms");
  const fmtDate = (v: string) => (v ? (p.calendar === "BS" ? adToBs(v) ?? v : v) : "—");
  const liveLines = f.lines.filter((l) => !isBlankLine(l)).length;
  return (
    <>
      <EntryFrame shell={shell} partyLabel="Vendor" partyName={vendor?.name}
        notice={doc && status !== "DRAFT" && <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[12px] text-amber-800">{status === "APPROVED" ? "Approved orders cannot be edited." : `This order is ${status!.toLowerCase()}.`}</p>}
        onFormKeyDown={(e) => shell.formKeyDown(e, { headerDone, ro })}
        summary={<HeaderSummary shell={shell} items={[vendor?.name ?? "Vendor", `Order ${doc ? String(doc.orderNumber) : f.docNumber || "—"}`, fmtDate(f.orderDate), `Expected ${fmtDate(f.expectedDate)}`]} />}
        header={<WideHeader>
          <HField label="Order No" span={2}><NumberField bare label="Order No" documentType="PURCHASE_ORDER" companyId={p.companyId} branchId={p.branchId} fyCode={p.fyCode} userId={p.userId} existingNumber={doc ? String(doc.orderNumber) : undefined} readOnly={ro} seriesId={f.numberSeriesId} number={f.docNumber} onChange={(c) => s.patch(c)} /></HField>
          <HField label="Order Date" span={2} error={s.err("orderDate")}><DateCell name="orderDate" label="Order Date" value={f.orderDate} onChange={(v) => { s.patch({ orderDate: v }); s.clearError("orderDate"); }} calendar={p.calendar} readOnly={ro} error={s.err("orderDate")} /></HField>
          <HField label="Vendor Ref No" span={2} error={s.err("vendorRefNo")}><TextInput name="vendorRefNo" label="Vendor Ref No" value={f.vendorRefNo} onChange={(v) => s.patch({ vendorRefNo: v })} readOnly={ro} error={s.err("vendorRefNo")} /></HField>
          <HField label="Vendor Ref Date" span={2} error={s.err("vendorRefDate")}><DateCell name="vendorRefDate" label="Vendor Ref Date" value={f.vendorRefDate} onChange={(v) => { s.patch({ vendorRefDate: v }); s.clearError("vendorRefDate"); }} calendar={p.calendar} readOnly={ro} error={s.err("vendorRefDate")} /></HField>
          <HField label="Expected By" span={2} error={s.err("expectedDate") ?? expectedDateOrderError}><DateCell name="expectedDate" label="Expected By" value={f.expectedDate} onChange={(v) => { s.patch({ expectedDate: v }); s.clearError("expectedDate"); }} calendar={p.calendar} readOnly={ro} error={s.err("expectedDate") ?? expectedDateOrderError} /></HField>
          <HField label="Vendor" span={4} required error={s.err("vendorGLId")}><VendorPicker vendors={vendors} vendorGLId={f.vendorGLId} readOnly={ro} contextKey={String(p.companyId)} onChange={(c) => { s.patch(c); s.clearError("vendorGLId", "subLedgerId"); }} /></HField>
          <HField label={vendor?.requiresSubLedger ? "Sub Ledger" : "Sub Ledger (not needed)"} span={3} required={!!vendor?.requiresSubLedger} error={s.err("subLedgerId")}><SubLedgerPicker subs={subs} requiresSubLedger={!!vendor?.requiresSubLedger} vendorGLId={f.vendorGLId} subLedgerId={f.subLedgerId} readOnly={ro} contextKey={String(p.companyId)} onChange={(c) => s.patch(c)} /></HField>
          <HField label="Agent" span={3} error={s.err("agentId")}><AgentPicker agents={agents} agentId={f.agentId} readOnly={ro} contextKey={String(p.companyId)} onChange={(c) => s.patch(c)} /></HField>
        </WideHeader>}
        lines={<LinesGrid fill kind="order" lines={f.lines} onChange={(lines) => s.patch({ lines })} lookups={lk} products={products} readOnly={ro} errors={s.errors} calendar={p.calendar} clearError={s.clearError} contextKey={String(p.companyId)} minimumExpectedDate={f.orderDate} />}
        below={<div className="shrink-0 space-y-2">
          <RemarksTable value={f.remarks} onChange={(v) => s.patch({ remarks: v })} readOnly={ro} companyId={p.companyId} error={s.err("remarks")} />
          {ro && doc && doc.lines.length > 0 && (
            <div className="overflow-x-auto rounded-sm border border-slate-300 bg-white/60" tabIndex={0} aria-label="Order line progress; scroll horizontally if needed">
              <div className="min-w-[760px]">
                <div className="grid grid-cols-[34px_minmax(220px,1fr)_110px_110px_110px_110px] gap-x-2 px-2 py-1 text-[11px] font-semibold text-slate-600 bg-slate-100 border-b border-slate-300"><span>#</span><span>Progress</span><span className="text-right">Ordered</span><span className="text-right">Received</span><span className="text-right">Billed</span><span className="text-right">Pending bill</span></div>
                {doc.lines.map((l) => (
                  <div key={l.id} className="grid grid-cols-[34px_minmax(220px,1fr)_110px_110px_110px_110px] gap-x-2 px-2 py-1 text-[12px] border-b border-slate-200 last:border-0">
                    <span className="text-slate-500">{l.lineNumber}</span><span className="break-words">{l.code} — {l.description}</span>
                    <span className="text-right tabular-nums whitespace-nowrap">{l.qty} {l.unitCode}</span><span className="text-right tabular-nums">{l.received}</span><span className="text-right tabular-nums">{l.billed}</span><span className="text-right tabular-nums">{l.pendingToBill}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          <h2 className="px-3 text-[13px] font-semibold">Billing Terms</h2>
          <TermsGrid terms={f.terms} onChange={(terms) => s.patch({ terms })} lookups={lk} masters={masters} lineCount={f.lines.filter((l) => !isBlankLine(l)).length} readOnly={ro} errors={s.errors} clearError={s.clearError} contextKey={String(p.companyId)} category="GENERAL" />
          {doc && ((doc.challans?.length ?? 0) > 0 || (doc.bills?.length ?? 0) > 0) && (
            <p className="text-[12px] text-slate-600">
              {doc.challans.length > 0 && <>Challans: {doc.challans.map((c: any) => `${c.challanNumber}${c.isConfirmed ? "" : " (draft)"}`).join(", ")}. </>}
              {doc.bills.length > 0 && <>Bills: {doc.bills.map((b: any) => `${b.invoiceNumber}${b.isPosted ? "" : " (draft)"}`).join(", ")}.</>}
            </p>
          )}
        </div>}
        partyPanel={<div className="space-y-0.5 px-2 py-1.5 text-[12px]">
          {vendor ? <><div className="truncate font-semibold text-ink" title={vendor.name}>{vendor.name}</div>
            {vendor.paymentTermDays != null && <div className="flex justify-between text-slate-600"><span>Payment terms</span><span>{vendor.paymentTermDays} days</span></div>}
            {vendor.creditLimit && <div className="flex justify-between text-slate-600"><span>Credit limit</span><span className="tabular-nums">{money(vendor.creditLimit)}</span></div>}</>
            : <p className="text-slate-500">Choose a vendor.</p>}
        </div>}
        stockPanel={<ProductInfoPanel lookups={lk} productId={f.lines[shell.focusLine]?.productId ?? ""} info={productInfo} calendar={p.calendar} currentRate={f.lines[shell.focusLine]?.rate ?? ""} />}
        ledger={<VendorLedgerPeek companyId={p.companyId} branchId={p.branchId} branchName={p.branchName} fiscalYear={lk.fiscalYears.find((y) => y.startDate <= f.orderDate && f.orderDate <= y.endDate)?.code ?? p.fyCode} date={f.orderDate} vendorGLId={f.vendorGLId} subLedgerId={f.subLedgerId} calendar={p.calendar} />}
        footerMain={<CountStrip items={doc ? [["Basic", money(doc.basicAmount)], ["Terms", money(doc.termAmount)], ["Total", money(doc.totalAmount)], ["Status", status ?? ""]] : [["Lines", liveLines], ["Status", "Draft"]]} />}
        footerButtons={<EntryButtons s={s} doc={doc} ro={ro} canEdit={!!doc && cfg.editable(doc)} canDelete={!!doc && cfg.deletable(doc)} onNew={() => p.onNew()} onClose={p.onClose} tabId={p.tabId} actions={actions} />} />
      {s.dialog && <Dialog spec={s.dialog} onClose={() => s.setDialog(null)} />}
      {s.help && <ShortcutsOverlay onClose={() => s.setHelp(false)} shortcuts={HELP} />}
    </>
  );
}
