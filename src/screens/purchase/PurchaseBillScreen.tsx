import { DateInput } from "../../components/DateInput";
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { createPortal } from "react-dom";
import { useEntryControl } from "../../lib/useEntryControl";
import { Copy, Pencil, PencilRuler, Plus, RotateCcw, Save, Send, Trash2, Undo2, X } from "lucide-react";
import { purchaseApi, type PDoc, type PListRow, type PLookups } from "../../api";
import { type ComboOption } from "../../components/Combobox";
import { Dialog, useDialog } from "../../components/Dialog";
import { ShortcutsOverlay } from "../../components/ShortcutsOverlay";
import { COMMON_HELP, HINTS, formEnterKey, money } from "../../components/purchase/Bits";
import { BillHeaderTable, BillRemarksTable, ImportDetailsButton, ImportDetailsDialog, IMPORT_FIELDS, importFilled, VendorBillsTable, useVendorBills } from "../../components/purchase/BillTables";
import { BillCostReconciliation } from "../../components/purchase/BillCostReconciliation";
import { NetCostingDialog } from "../../components/purchase/NetCostingDialog";
import { LinesGrid, type ColKey } from "../../components/purchase/LinesGrid";
import { ProductInfoPanel, useProductInfo } from "../../components/purchase/ProductInfo";
import { RailPanel, useRail, useRailWidth } from "../../components/purchase/Rails";
import { VendorLedgerPeek } from "../../components/purchase/VendorLedgerPeek";
import { useTermsDialog } from "../../components/purchase/TermsDialog";
import { PurchaseInvoiceTotals } from "../../components/purchase/PurchaseInvoiceTotals";
import {
  alwaysShowTerms, blankLine, calculatedLineAmount, copyBillForm, dateErr, dateOrderErr, defaultDate, effectiveQty, isBlankLine, isBlankTerm, lineAmount, lineFromDoc, lineToPayload, str, termFromDoc, termToPayload, trimDec, validateLines, validateTerms,
  type LineRow, type TermRow,
} from "../../lib/purchaseForm";
import { parseDec } from "../../../shared/decimal";
import { fmt, toMicro } from "../../../shared/purchase-calculation";
import { toPaise } from "../../lib/money";
import { isForeign, nprRate } from "../../lib/foreignRate";
import { adToBs } from "../../lib/nepaliDate";
import { previewPurchase } from "../../../shared/purchase-preview";
import type { PurchaseScreenProps } from "./PurchaseOrderScreen";
import { useDocScreen, type DocConfig, type DocSnapshot, type Errors } from "./useDocScreen";

export const STATE_TONE: Record<string, "slate" | "green" | "amber" | "blue"> = { DRAFT: "slate", POSTED: "green", REVERSED: "amber", REVERSAL: "blue" };
export const OPTIONS = [{ value: "DRAFT", label: "Draft" }, { value: "POSTED", label: "Posted" }, { value: "REVERSED", label: "Reversed" }, { value: "REVERSAL", label: "Reversal bills" }, { value: "RETURN", label: "Purchase returns" }];
const TAB_ONLY = new Set(["Alt+4", "F4 / /", "Ctrl+↑ / Ctrl+↓", "Alt+1 / Alt+2 / Alt+3", "F3 / Ctrl+N", "Esc"]);
const HELP: [string, string][] = [
  ...COMMON_HELP.filter(([key]) => !TAB_ONLY.has(key)),
  ["F3 / Ctrl+N", "New bill in a new tab"],
  ["F6", "Add a line"],
  ["Alt+Shift+V / Alt+Shift+L", "Jump to the vendor / to the first line"],
  ["Alt+Shift+G", "Vendor ledger peek window; press again or Esc to close"],
  ["Esc", "Close the vendor-ledger peek; otherwise cancel editing or close the terms dialog"],
  ["Alt+, / Alt+.", "Previous / next tab"],
  ["Alt+W", "Close this tab"],
  ["Alt+1 / Alt+2", "Sidebar / the form"],
  ["Alt+Shift+H / S", "Toggle the header / show or hide the Stock panel"],
  ["F8", "Open header terms"],
  ["Alt+Shift+N", "Net costing: product-wise rates after line and header terms, VAT left out (saved bill)"],
  ["Ctrl+Shift+C", "Copy this bill into a new draft"],
  ["Ctrl+Shift+Enter", "Post (while entering: save, then post)"],
  ["Shift+Enter (Remarks)", "New line in Remarks; Enter carries on to header terms"],
  ["Post", "Writes the journal voucher; a posted bill cannot be edited, only reversed"],
];
const BILL_HINTS = [...HINTS.filter((h) => !h.startsWith("F4")), "F6: Add line", "F8: Terms", "Alt+Shift+N: Net cost", "Alt+Shift+V: Vendor", "Alt+Shift+L: Lines"];

export interface BForm {
  numberSeriesId: string; docNumber: string; invoiceDate: string; invoiceType: "LOCAL" | "IMPORT"; purchaseType: string; vendorGLId: string; subLedgerId: string; agentId: string; vendorInvoiceNo: string; vendorInvoiceDate: string;
  dueDays: string; dueDate: string; remarks: string; tdsApplicable: boolean; purchaseChallanId: string; purchaseOrderId: string; importCostForBillId: string; importCostAllocationBasis: "VALUE" | "QUANTITY"; importCostTreatment: "CIF" | "LANDED_ONLY"; challanNo: string; orderNo: string;
  lines: LineRow[]; terms: TermRow[]; headerTermsSet?: boolean; imp: Record<string, string>;
}
const iso10 = (v: unknown) => (v ? String(v).slice(0, 10) : "");
// One bill, open in one tab of the purchase bill workspace. The workspace owns the lookups, the list and the tabs; this screen owns the document.
// The whole bill is one screen of tables: header, lines, terms, totals.
export interface BillEntryProps extends PurchaseScreenProps {
  tabId: number;
  lookups: PLookups;
  docId: number | null;
  initialForm?: BForm;
  fromChallan: { id: number; n: number } | null;
  hookSnapRef: MutableRefObject<DocSnapshot<BForm> | null>;
  onMeta: (tabId: number, meta: { title: string; dirty: boolean; docId: number | null; state: string | null }) => void;
  onNew: (prefill?: BForm) => void;
  onClose: (tabId: number) => void;
  onListChanged: () => void;
}

export default function PurchaseBillEntry(p: BillEntryProps) {
  const cfg = useMemo<DocConfig<BForm>>(() => ({
    kind: "bills", title: "Purchase Bill", singular: "Bill", statusOptions: OPTIONS,
    emptyForm: (lk) => ({
      numberSeriesId: "", docNumber: "", invoiceDate: defaultDate(lk.fiscalYears.find((y) => y.code === p.fyCode)), invoiceType: "LOCAL", purchaseType: "GOODS_PURCHASE_OTHERS", vendorGLId: "", subLedgerId: "", agentId: "",
      vendorInvoiceNo: "", vendorInvoiceDate: "", dueDays: "", dueDate: "", remarks: "", tdsApplicable: false, purchaseChallanId: "", purchaseOrderId: "", importCostForBillId: "", importCostAllocationBasis: "VALUE", importCostTreatment: "CIF", challanNo: "", orderNo: "",
      lines: [blankLine()], terms: alwaysShowTerms(lk.terms), imp: {},
    }),
    toForm: (d: PDoc, lk) => {
      const prods = new Map(lk.products.map((x) => [String(x.id), x]));
      const imp: Record<string, string> = {};
      for (const k of IMPORT_FIELDS) imp[k.key] = str(d.importDetail?.[k.key]);
      return {
        numberSeriesId: str(d.numberSeriesId), docNumber: str(d.invoiceNumber), invoiceDate: str(d.invoiceDate), invoiceType: d.invoiceType, purchaseType: str(d.purchaseType), vendorGLId: str(d.vendorGLId), subLedgerId: str(d.subLedgerId), agentId: str(d.agentId),
        vendorInvoiceNo: str(d.vendorInvoiceNo), vendorInvoiceDate: str(d.vendorInvoiceDate), dueDays: str(d.dueDays), dueDate: str(d.dueDate), remarks: str(d.remarks), tdsApplicable: !!d.tdsApplicable,
        purchaseChallanId: str(d.purchaseChallanId), purchaseOrderId: str(d.purchaseOrderId), importCostForBillId: str(d.importCostForBillId), importCostAllocationBasis: d.importCostAllocationBasis === "QUANTITY" ? "QUANTITY" : "VALUE", importCostTreatment: d.importCostTreatment === "LANDED_ONLY" ? "LANDED_ONLY" : "CIF", challanNo: str(d.challanNumber), orderNo: str(d.orderNumber),
        lines: d.lines.length ? d.lines.map((l) => {
          const row = lineFromDoc(l, prods.get(str(l.productId)));
          if (!isForeign(imp.currencyCode) || l.foreignRate == null) return row;
          const foreignRow = { ...row, rate: trimDec(l.foreignRate), basicAmount: trimDec(l.foreignAmount ?? ""), amountEdited: false };
          const calculated = calculatedLineAmount(foreignRow, prods.get(str(l.productId)));
          const amount = l.foreignAmount == null ? calculated : trimDec(l.foreignAmount);
          return { ...foreignRow, basicAmount: amount, amountEdited: l.foreignAmount != null && toPaise(amount) !== toPaise(calculated) };
        }).map((row) => ({ ...row, termsSet: true })) : [blankLine()], terms: (d.terms ?? []).map(termFromDoc), headerTermsSet: true, imp,
      };
    },
    toPayload: (f, doc) => {
      const prods = new Map(lkRef.current!.products.map((x) => [String(x.id), x]));
      const masters = new Map(lkRef.current!.terms.map((x) => [String(x.id), x]));
      const nn = (v: string) => v.trim() || null;
      return {
        ...(doc ? {} : { invoiceNumber: f.docNumber.trim() || null, numberSeriesId: f.numberSeriesId ? Number(f.numberSeriesId) : null }),
        invoiceDate: f.invoiceDate, invoiceType: f.invoiceType, purchaseType: f.purchaseType, vendorGLId: Number(f.vendorGLId), subLedgerId: f.subLedgerId ? Number(f.subLedgerId) : null,
        agentId: f.agentId ? Number(f.agentId) : null, vendorInvoiceNo: nn(f.vendorInvoiceNo), vendorInvoiceDate: f.vendorInvoiceDate || null,
        dueDays: f.dueDays ? Number(f.dueDays) : null, dueDate: f.dueDate || null, remarks: nn(f.remarks), tdsApplicable: f.tdsApplicable,
        purchaseChallanId: f.purchaseChallanId ? Number(f.purchaseChallanId) : null, purchaseOrderId: f.purchaseOrderId ? Number(f.purchaseOrderId) : null,
        importCostForBillId: f.importCostForBillId ? Number(f.importCostForBillId) : null, importCostAllocationBasis: f.importCostAllocationBasis, importCostTreatment: f.importCostTreatment,
        lines: f.lines.filter((l) => !isBlankLine(l)).map((l) => {
          const row = lineToPayload(l, prods.get(l.productId), "bill");
          if (f.invoiceType !== "IMPORT" || !isForeign(f.imp.currencyCode) || (doc && doc.lines.some((x: any) => x.foreignRate == null))) return row;
          const foreignAmount = lineAmount(l, prods.get(l.productId));
          return { ...row, rate: null, foreignRate: row.rate, foreignAmount: foreignAmount || null,
            ...(l.amountEdited ? { basicAmount: nprRate(l.basicAmount, f.imp.exchangeRate) } : {}) }; // line amount is typed in document currency; the override is stored in NPR
        }),
        terms: f.terms.filter((t) => !isBlankTerm(t)).map((t) => termToPayload(t, masters.get(t.termId))),
        importDetail: f.invoiceType === "IMPORT" ? Object.fromEntries(IMPORT_FIELDS.map((k) => [k.key, nn(f.imp[k.key] ?? "")])) : null,
      };
    },
    validate: (f, lk) => {
      const e: Errors = {};
      const vendor = lk.vendors.find((v) => String(v.id) === f.vendorGLId);
      e.invoiceDate = dateErr("Invoice date", f.invoiceDate, true);
      if (!vendor) e.vendorGLId = "Pick the vendor.";
      else if (vendor.requiresSubLedger && !f.subLedgerId) e.subLedgerId = `${vendor.code} needs a sub ledger.`;
      e.vendorInvoiceDate = dateErr("Vendor invoice date", f.vendorInvoiceDate);
      e.dueDate = dateErr("Due date", f.dueDate);
      if (!e.invoiceDate && !e.dueDate) e.dueDate = dateOrderErr(f.invoiceDate, f.dueDate, "Due date cannot be before the invoice date.");
      if (f.dueDays && !/^\d{1,4}$/.test(f.dueDays)) e.dueDays = "Due days must be a whole number.";
      if (f.importCostForBillId && !f.purchaseType.startsWith("SERVICE_PURCHASE_")) e.importCostForBillId = "Only a service purchase bill can be linked to a goods bill as a cost.";
      for (const k of IMPORT_FIELDS) if (f.invoiceType === "IMPORT" && k.kind === "date") { const m = dateErr(k.label, f.imp[k.key] ?? ""); if (m) e[`imp.${k.key}`] = m; }
      const live = f.lines.filter((l) => !isBlankLine(l)).length;
      f.lines.forEach((l, i) => { const p = lk.products.find((x) => String(x.id) === l.productId); if (!isBlankLine(l) && !l.locationId && p?.type === "STOCK" && p.defaultLocationId) e[`L.${i}.more`] = `Line ${i + 1}: choose the location (More).`; });
      // location, batch and dates are one "More" cell on a bill line
      for (const [key, message] of Object.entries(validateLines(f.lines, new Map(lk.products.map((x) => [String(x.id), x])), { rate: "required", tracking: true, units: new Map(lk.units.map((unit) => [unit.id, unit])) }))) {
        const more = key.replace(/^(L\.\d+)\.(lc|b|mf|ex)$/, "$1.more");
        if (!e[more]) e[more] = message;
      }
      Object.assign(e, validateTerms(f.terms, new Map(lk.terms.map((x) => [String(x.id), x])), live));
      return e;
    },
    editable: (d) => !d.isPosted, deletable: (d) => !d.isPosted, label: (d) => d.invoiceNumber,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [p.fyCode]);
  const lkRef = useMemo(() => ({ current: null as ReturnType<typeof useDocScreen>["lookups"] }), []);
  const restored = useRef(p.hookSnapRef.current);
  const localDirty = useRef(false);
  const ecReturn = useEntryControl(p.companyId, "PURCHASE_RETURN");
  const s = useDocScreen<BForm>(cfg, { companyId: p.companyId, branchId: p.branchId, fyCode: p.fyCode, userId: p.userId, calendar: p.calendar }, {
    setStatus: p.setStatus, dirtyRef: localDirty, externalMessage: p.externalMessage, hints: BILL_HINTS,
    sharedLookups: p.lookups, skipList: true, initialDocId: p.docId, initialForm: p.initialForm, restore: restored.current, snapshotRef: p.hookSnapRef,
    onNew: () => p.onNew(), onDeleted: () => p.onClose(p.tabId), onListChanged: p.onListChanged,
  });
  lkRef.current = s.lookups;
  const f = s.form, lk = s.lookups, doc = s.doc, ro = s.readOnly;
  const products = useMemo(() => new Map((lk?.products ?? []).map((x) => [String(x.id), x])), [lk]);
  const masters = useMemo(() => new Map((lk?.terms ?? []).map((x) => [String(x.id), x])), [lk]);
  // an IMPORT bill in a foreign currency is typed in it (an older saved bill without foreign rates stays in NPR)
  const foreignOn = !!f && f.invoiceType === "IMPORT" && isForeign(f.imp.currencyCode) && !(doc && doc.lines.some((l: any) => l.foreignRate == null));
  const invoicePreview = useMemo(() => {
    if (!f) return previewPurchase([], [], new Map(), true);
    const liveLines = f.lines.filter((line) => !isBlankLine(line));
    let incompleteLines = liveLines.length === 0;
    const pricedLines = liveLines.flatMap((line, index) => {
      const product = products.get(line.productId);
      const qty = effectiveQty(line, product);
      const invalidAltUnit = !!line.altQty && !line.altUnitId; // a pre-filled unit with no alternate quantity is fine
      const validQty = !!qty && !!parseDec(qty) && parseDec(qty)!.n > 0n;
      const validRate = !!line.rate && !!parseDec(line.rate);
      if (!product || invalidAltUnit || !validQty || !validRate) {
        incompleteLines = true;
        return [];
      }
      const pricingLine = foreignOn && isForeign(f.imp.currencyCode)
        ? { ...line, rate: nprRate(line.rate, f.imp.exchangeRate), ...(line.amountEdited ? { basicAmount: nprRate(line.basicAmount, f.imp.exchangeRate) } : {}) }
        : line;
      const amount = lineAmount(pricingLine, product); // a foreign-currency bill is priced in NPR like the server does
      if (!amount) {
        incompleteLines = true;
        return [];
      }
      return [{ lineNumber: index + 1, basicAmount: amount }];
    });
    const terms = f.terms.filter((term) => !isBlankTerm(term)).map((term) => ({
      rowKey: term.key, termId: Number(term.termId), lineNumber: term.lineNumber, calcType: term.calcType,
      rate: term.rate, inputAmount: term.inputAmount, isOverridden: term.isOverridden, overrideAmount: term.overrideAmount,
    }));
    const termMasters = new Map((lk?.terms ?? []).map((term) => [term.id, term]));
    return previewPurchase(pricedLines, terms, termMasters, incompleteLines);
  }, [f, lk?.terms, products, foreignOn]);

  const liveLines = f ? f.lines.filter((line) => !isBlankLine(line)).length : 0;
  // No terms set up → no term fields anywhere: the line Term / Basic Amount columns go when there is no productwise term, the footer
  // "Net terms" (and F8) when there is no header term. A term already on the document always keeps its place.
  const activeTerms = (lk?.terms ?? []).filter((t) => t.isActive);
  const onDoc = (productwise: boolean) => (f?.terms ?? []).some((t) => !isBlankTerm(t) && !!masters.get(t.termId)?.isProductwise === productwise);
  const hasLineTerms = activeTerms.some((t) => t.isProductwise) || onDoc(true);
  const hasHeaderTerms = activeTerms.some((t) => !t.isProductwise) || onDoc(false);
  const hasHeaderTermsRef = useRef(hasHeaderTerms);
  hasHeaderTermsRef.current = hasHeaderTerms;
  const T = useTermsDialog({
    lines: f?.lines ?? [], terms: f?.terms ?? [], lookups: lk, products, masters, readOnly: ro, saved: !!doc, preview: invoicePreview,
    savedBasic: doc ? str(doc.basicAmount) : undefined, savedNet: doc ? str(doc.totalAmount) : undefined,
    errors: s.errors, clearError: s.clearError, setTerms: (terms, done) => s.patch({ terms, ...done }), headerTermsSet: f?.headerTermsSet, contextKey: String(p.companyId), noun: "bill",
  });
  const termsRef = useRef(T);
  termsRef.current = T;
  const updateBillLines = (nextLines: LineRow[]) => T.updateLines(nextLines, (change) => s.patch(change));
  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if (event.key !== "F6" || T.isOpen || !f || ro) return;
      event.preventDefault();
      window.dispatchEvent(new Event("namo:bill-add-line"));
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [T.isOpen, f, ro]);

  // ---- tab state: title / unsaved mark for the tab strip (Alt+, / Alt+. move between tabs, Alt+W closes this one; the workspace handles those) ----
  useEffect(() => { p.onMeta(p.tabId, { title: doc ? String(doc.invoiceNumber) : "New bill", dirty: s.dirty, docId: doc?.id ?? p.docId ?? null, state: doc?.state ?? null }); }, [doc?.invoiceNumber, doc?.id, doc?.state, s.dirty, p.tabId]);
  // A save that found a problem in the import details opens their dialog and puts the cursor on the field; every other field is already on screen
  // and useDocScreen moves the cursor to it.
  useEffect(() => {
    const first = Object.keys(s.errors).find((key) => s.errors[key] && key.startsWith("imp."));
    if (!first) return;
    setImportDlg((current) => current ?? "manual");
    window.setTimeout(() => document.querySelector<HTMLElement>(`[data-field="${first}"]`)?.focus(), 60);
  }, [s.errors]);

  // What a confirmed challan gives a bill: vendor, agent, links and the lines still to be billed (nothing is saved).
  const loadChallan = async (challanId: number) => {
    const [b, c] = await Promise.all([purchaseApi.billFromChallan(p.companyId, challanId), purchaseApi.get("challans", challanId, p.companyId)]);
    const prods = new Map(lk!.products.map((x) => [String(x.id), x]));
    const lines: LineRow[] = (b.lines as any[]).map((l) => ({
      ...blankLine({ productId: str(l.productId), qty: trimDec(l.qty), rate: trimDec(l.rate), locationId: str(l.locationId), batchNo: str(l.batchNo), manufactureDate: iso10(l.manufactureDate), expiryDate: iso10(l.expiryDate), purchaseOrderLineId: str(l.purchaseOrderLineId), challanLineId: str(l.challanLineId), link: "From challan" }),
      altUnitId: str(prods.get(str(l.productId))?.alternateUnits[0]?.unitId),
      unitId: prods.get(str(l.productId))?.baseUnitId ? "" : str(l.unitId),
    }));
    return {
      number: String(c.challanNumber),
      fields: { vendorGLId: str(b.vendorGLId), subLedgerId: str(b.subLedgerId), agentId: str(b.agentId), purchaseChallanId: str(b.purchaseChallanId), purchaseOrderId: str(b.purchaseOrderId), challanNo: str(c.challanNumber), orderNo: str(c.orderNumber), lines } satisfies Partial<BForm>,
    };
  };
  // start from a confirmed challan (the "Create Bill" button on the challan screen)
  const started = useRef(0);
  useEffect(() => {
    if (restored.current || !p.fromChallan || !lk || started.current === p.fromChallan.n) return;
    started.current = p.fromChallan.n;
    (async () => {
      try {
        const r = await loadChallan(p.fromChallan!.id);
        s.newDoc({ ...cfg.emptyForm(lk), ...r.fields });
        s.flash(`Bill started from challan ${r.number}: enter the vendor's invoice details and check the rates`, "info");
      } catch (e) { s.flash((e as Error).message, "err"); }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.fromChallan, lk]);

  // the Challan field of the header: confirmed challans a new goods bill can start from; picking one prefills the bill
  const dialog = useDialog();
  const [challans, setChallans] = useState<PListRow[]>([]);
  useEffect(() => {
    if (s.doc) return;
    purchaseApi.list("challans", { companyId: p.companyId, branchId: p.branchId, fiscalYear: "", status: "CONFIRMED" }).then((r) => setChallans(r.rows)).catch(() => setChallans([]));
  }, [p.companyId, p.branchId, s.doc?.id, s.mode, f?.purchaseChallanId]);
  const pickChallan = async (value: string) => {
    if (!f) return;
    if (!value) { // cleared: the lines stay, but they are no longer tied to a challan
      s.patch({ purchaseChallanId: "", purchaseOrderId: "", challanNo: "", orderNo: "", lines: f.lines.map((l) => (l.challanLineId || l.purchaseOrderLineId || l.link ? { ...l, challanLineId: "", purchaseOrderLineId: "", link: "" } : l)) });
      return;
    }
    if (value === f.purchaseChallanId) return;
    if (f.lines.some((l) => !isBlankLine(l)) && !(await dialog.confirm("Replace the lines already entered with the lines of this challan?", { confirmLabel: "Replace" }))) return;
    try {
      const r = await loadChallan(Number(value));
      s.patch(r.fields);
      s.clearError("vendorGLId", "subLedgerId", "lines");
      s.flash(`Filled from challan ${r.number}: check the rates`, "info");
      window.setTimeout(() => document.querySelector<HTMLElement>('[data-field="purchaseType"]:not(:disabled)')?.focus(), 60);
    } catch (e) { s.flash((e as Error).message, "err"); }
  };

  // posted goods bills that a service bill can be linked to as a cost
  const [mains, setMains] = useState<PListRow[]>([]);
  // Import details live in a dialog ("auto": opened by the flow after the header, "manual": by the user or a save error); the linked-costs table stays collapsed until opened.
  const [importDlg, setImportDlg] = useState<null | "auto" | "manual">(null);
  const importAutoOpened = useRef(false);
  const [netOpen, setNetOpen] = useState(false);
  // net costing reads the saved bill: it needs one, with goods lines of its own (an additional bill only carries charges for its main bill)
  const canNetCost = !!doc && !doc.mainBillId && (doc.lines?.length ?? 0) > 0;
  useEffect(() => { if (!canNetCost) setNetOpen(false); }, [canNetCost, doc?.id]);
  useEffect(() => {
    purchaseApi.list("bills", { companyId: p.companyId, branchId: p.branchId, fiscalYear: "", status: "POSTED" }).then((r) => setMains(r.rows.filter((x) => !x.isAdditional))).catch((e: Error) => s.flash(e.message, "err", "Could not load the bill list"));
  }, [p.companyId, p.branchId, s.doc?.id, s.mode]);
  const sourceTargetOpts = useMemo<ComboOption[]>(() => {
    const o = mains.filter((x) => String(x.purchaseType).startsWith("GOODS_PURCHASE_") && !x.isAdditional)
      .map((x) => ({ value: String(x.id), label: `${x.invoiceNumber} — ${x.vendorName} (${x.invoiceDate})${x.invoiceType === "IMPORT" ? " · import" : " · local"}` }));
    if (f?.importCostForBillId && !o.some((x) => x.value === f.importCostForBillId) && doc?.importCostTarget) {
      o.push({ value: f.importCostForBillId, label: doc.importCostTarget.invoiceNumber });
    }
    return o;
  }, [mains, f?.importCostForBillId, doc]);

  // The import dialog opens by itself once per bill; switching away from "Import" (or another bill) arms it again.
  useEffect(() => {
    if (!f || f.invoiceType !== "IMPORT") { importAutoOpened.current = false; setImportDlg(null); }
  }, [f?.invoiceType, doc?.id]);

  // the vendor's other bills: shown in a table, and the source of the "vendor invoice number already used" warning in the header
  const ec = useEntryControl(p.companyId, "PURCHASE_BILL");
  const vendorBills = useVendorBills(p.companyId, p.branchId, f?.vendorGLId ?? "", doc?.id, f?.vendorInvoiceNo ?? "");

  const vendor = lk?.vendors.find((v) => String(v.id) === (f?.vendorGLId ?? ""));
  // side panels: the header folds to the left edge; the vendor and stock panels to the right edge (the right ones start folded on a narrow window)
  const narrow = typeof window !== "undefined" && window.innerWidth < 1400;
  const [hdrOff, setHdrOff] = useState(false);
  const [rightOff, setRightOff] = useRail("bill.vendor", narrow);
  const [rightTab, setRightTab] = useState<"vendor" | "stock">(() => {
    try { return localStorage.getItem("bill.right.tab") === "stock" ? "stock" : "vendor"; }
    catch { return "vendor"; }
  });
  useEffect(() => { try { localStorage.setItem("bill.right.tab", rightTab); } catch { /* storage is optional */ } }, [rightTab]);
  // The vendor ledger opens as a floating peek window (like the calculator), over the screen; the right panel stays as it is.
  const [ledgerPeek, setLedgerPeek] = useState(false);
  const ledgerReturnFocus = useRef<HTMLElement | null>(null);
  const [vendorWidth, setVendorWidth] = useRailWidth("bill.vendor");
  const [stockWidth, setStockWidth] = useRailWidth("bill.stock");
  const ledgerFiscalYear = lk?.fiscalYears.find((y) => f && y.startDate <= f.invoiceDate && f.invoiceDate <= y.endDate)?.code ?? p.fyCode;
  const closeLedgerPeek = useCallback((restoreFocus: boolean) => {
    setLedgerPeek(false);
    if (restoreFocus) window.requestAnimationFrame(() => {
      const el = ledgerReturnFocus.current;
      if (el?.isConnected) el.focus();
    });
  }, []);
  const openLedgerPeek = useCallback(() => {
    ledgerReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setLedgerPeek(true);
  }, []);
  const toggleLedgerPeek = useCallback(() => {
    if (ledgerPeek) closeLedgerPeek(true);
    else openLedgerPeek();
  }, [ledgerPeek, closeLedgerPeek, openLedgerPeek]);
  const selectPanel = useCallback((tab: "vendor" | "stock") => {
    setRightTab(tab);
    setRightOff(false);
  }, [setRightOff]);
  useEffect(() => { setHdrOff(false); }, [doc?.id]);
  const [focusLine, setFocusLine] = useState(0); // the line the cursor is on drives the stock panel
  const focusProduct = f?.lines[focusLine]?.productId ?? "";
  const productInfo = useProductInfo(p.companyId, p.branchId, focusProduct);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.('[role="dialog"]')) return;
      // F8 on its own opens header terms (Chrome on Windows keeps Alt+Shift+T for its toolbar)
      if (e.key === "F8" && !e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat && hasHeaderTermsRef.current) termsRef.current.open({ scope: "header" });
        return;
      }
      if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey) return;
      // the physical key (works on any keyboard layout, e.g. Nepali); e.key only when the browser gives no code
      const key = e.code.startsWith("Key") ? e.code.slice(3) : e.key.length === 1 ? e.key.toUpperCase() : "";
      if (key === "G") {
        e.preventDefault();
        e.stopPropagation();
        toggleLedgerPeek();
        return;
      }
      if (key === "V" || key === "L") {
        e.preventDefault();
        e.stopPropagation();
        if (key === "V") setHdrOff(false); // the vendor is in the header; the lines are always on screen
        // the vendor field itself (the old selector also matched the Challan box, which comes first)
        const sel = key === "V" ? '[data-field="vendorGLId"]' : '[data-field="L.0.p"]';
        window.setTimeout(() => document.querySelector<HTMLElement>(`${sel}:not(:disabled)`)?.focus(), 50);
        return;
      }
      if (key === "S") {
        e.preventDefault();
        e.stopPropagation();
        if (!rightOff && !ledgerPeek && rightTab === "stock") setRightOff(true);
        else selectPanel("stock");
        return;
      }
      if (key === "N") {
        e.preventDefault();
        e.stopPropagation();
        if (canNetCost) setNetOpen((v) => !v);
        return;
      }
      if (key !== "H") return;
      e.preventDefault();
      e.stopPropagation();
      setHdrOff((v) => !v);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [rightOff, rightTab, ledgerPeek, toggleLedgerPeek, canNetCost]);
  useEffect(() => {
    if (!ledgerPeek) return;
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || (e.target as HTMLElement | null)?.closest?.('[role="dialog"]')) return;
      e.preventDefault();
      e.stopPropagation();
      closeLedgerPeek(true);
    };
    document.addEventListener("keydown", onEscape, true);
    return () => document.removeEventListener("keydown", onEscape, true);
  }, [ledgerPeek, closeLedgerPeek]);
  // a save that found a problem in a header field opens the header again, so the field can be seen and fixed
  useEffect(() => {
    if (Object.entries(s.errors).some(([key, message]) => message && !/^(L\.|T\.|imp\.)/.test(key) && key !== "lines" && key !== "terms")) setHdrOff(false);
  }, [s.errors]);

  const state = doc?.state as string | undefined;
  const reversible = !!doc && (state === "POSTED" || state === "RETURN");
  // goods can go back from a live main goods bill that is not an import bill (the server says why when it refuses)
  const returnable = !!doc && state === "POSTED" && !doc.mainBillId && !doc.importCostForBillId && doc.invoiceType !== "IMPORT" && String(doc.purchaseType).startsWith("GOODS_PURCHASE_") && doc.lines.some((l: any) => Number(l.returnableQty) > 0);
  const correctable = !!doc && state === "POSTED" && !doc.mainBillId && !doc.importCostForBillId;
  const askReturn = () => {
    if (!doc) return;
    const fy = lk?.fiscalYears.find((y) => y.code === p.fyCode);
    const d0 = defaultDate(fy);
    const rt: { returnDate: string; reason: string; debitNoteNo: string; lines: { billLineId: number; qty: string }[] } = { returnDate: d0 < doc.invoiceDate ? doc.invoiceDate : d0, reason: "", debitNoteNo: "", lines: [] };
    const qtys = new Map<number, string>();
    const sync = () => { rt.lines = [...qtys].filter(([, q]) => q.trim() !== "").map(([billLineId, qty]) => ({ billLineId, qty })); };
    s.run({
      action: "return", title: "Return goods to the vendor", button: "Post return", payload: rt,
      body: (
        <div className="space-y-2">
          <p>Enter the quantity sent back per line. A debit note is posted at once in the same share of the bill's charges, and the goods leave stock.</p>
          <table className="xl-table w-full text-[12px]">
            <thead><tr><th className="text-left">#</th><th className="text-left">Product</th><th className="text-right">Bought</th><th className="text-right">Can return</th><th className="text-right">Return qty</th></tr></thead>
            <tbody>
              {doc.lines.map((l: any) => Number(l.returnableQty) > 0 && (
                <tr key={l.id}>
                  <td className="text-left tabular-nums">{l.lineNumber}</td>
                  <td className="truncate text-left">{lk?.products.find((x) => x.id === l.productId)?.description ?? l.productId}</td>
                  <td className="text-right tabular-nums">{trimDec(l.qty)}</td>
                  <td className="text-right tabular-nums">{trimDec(l.returnableQty)}</td>
                  <td className="text-right"><input data-af={l === doc.lines.find((x: any) => Number(x.returnableQty) > 0) ? true : undefined} inputMode="decimal" aria-label={`Return quantity, line ${l.lineNumber}`} className="fld w-24 text-right" onChange={(e) => { qtys.set(l.id, e.target.value.trim()); sync(); }} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <label className="block text-[12px]">Return date ({p.calendar})<DateInput fieldName="returnDate" value={rt.returnDate} onChange={(v) => { rt.returnDate = v; }} calendar={p.calendar} hasError={false} onBlurField={() => {}} /></label>
          {ecReturn("debitNoteNo").show && <label className="block text-[12px]">Vendor's debit / credit note no.{ecReturn("debitNoteNo").mandatory ? " *" : " (optional)"}<input maxLength={30} onChange={(e) => { rt.debitNoteNo = e.target.value; }} className="fld mt-0.5" /></label>}
          {ecReturn("reason").show && <label className="block text-[12px]">Reason{ecReturn("reason").mandatory ? " *" : ""}<input maxLength={200} onChange={(e) => { rt.reason = e.target.value; }} className="fld mt-0.5" /></label>}
        </div>
      ),
      done: (d, r) => `Return ${r.invoiceNumber} posted for ${money(r.totalAmount)} (voucher ${r.voucherNumber})`,
    });
  };
  const askCorrect = () => {
    if (!doc) return;
    const fy = lk?.fiscalYears.find((y) => y.code === p.fyCode);
    const d0 = defaultDate(fy), rv = { date: d0 < doc.invoiceDate ? doc.invoiceDate : d0, reason: "" };
    s.run({
      action: "reverse-and-copy", title: "Reverse and correct?", button: "Reverse and open copy", danger: true, payload: rv,
      body: (
        <div className="space-y-2">
          <p>Reverse <b className="font-mono">{doc.invoiceNumber}</b> and open a draft copy of it (same vendor, lines, charges and details) so you can fix what was wrong and post it again.</p>
          <label className="block text-[12px]">Reversal date<DateHolder initial={rv.date} calendar={p.calendar} onChange={(v) => { rv.date = v; }} /></label>
          <label className="block text-[12px]">Reason<input defaultValue="" maxLength={200} onChange={(e) => { rv.reason = e.target.value; }} className="fld mt-0.5" /></label>
        </div>
      ),
      done: (d) => `Reversed; draft ${d.invoiceNumber} is ready to correct`,
    });
  };
  // A new draft from this bill (any state): same vendor, lines and charges, dated today, without the vendor invoice no., links or declaration no.
  const canCopy = !!doc && !!lk && state !== "REVERSAL" && state !== "RETURN" && !doc.mainBillId;
  const copyBill = () => { if (doc && lk) p.onNew(copyBillForm(cfg.toForm(doc, lk), cfg.emptyForm(lk).invoiceDate)); };
  const askPost = () => {
    if (!doc || state !== "DRAFT") return;
    s.run({ action: "post", title: "Post bill?", body: <>Post <b className="font-mono">{doc.invoiceNumber}</b> for <b>{money(doc.totalAmount)}</b>? A balanced journal voucher is written and the bill can no longer be edited or deleted — only reversed.</>, button: "Post", done: (d, r) => `Posted ${d.invoiceNumber}${d.journalVoucher ? ` (voucher ${d.journalVoucher.voucherNumber})` : ""}${r.warnings?.length ? ` — check: ${r.warnings.join(" ")}` : ""}` });
  };
  // Ctrl+Shift+Enter while entering: save first, then ask to post once the saved draft is back
  const postAfterSave = useRef(false);
  const shortcutRef = useRef({ askPost, copyBill, canCopy, ro, save: s.save, busy: !!s.dialog || T.isOpen || !!importDlg });
  shortcutRef.current = { askPost, copyBill, canCopy, ro, save: s.save, busy: !!s.dialog || T.isOpen || !!importDlg };
  useEffect(() => {
    if (postAfterSave.current && ro && doc && !s.dirty) { postAfterSave.current = false; askPost(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ro, doc, s.dirty]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey || e.repeat || e.isComposing) return;
      const r = shortcutRef.current;
      if (r.busy || (e.target as HTMLElement | null)?.closest?.('[aria-modal="true"]')) return;
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        if (r.ro) r.askPost();
        else { postAfterSave.current = true; void r.save().then((ok) => { if (!ok) postAfterSave.current = false; }); }
      } else if (e.code === "KeyC") {
        // a copy of the saved bill as a new draft; selected text in a field still copies with Ctrl+C
        if (!r.ro || !r.canCopy) return;
        e.preventDefault();
        e.stopPropagation();
        r.copyBill();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, []);
  const actions = doc && (
    <>
      {canCopy && <button data-nav className="btn" onClick={copyBill} title="Copy into a new draft (Ctrl+Shift+C)"><Copy size={14} /> Copy <span className="kbd">Ctrl+Shift+C</span></button>}
      {state === "DRAFT" && <button data-nav className="btn btn-primary" onClick={askPost} title="Post (Ctrl+Shift+Enter)"><Send size={14} /> Post <span className="kbd">Ctrl+Shift+Enter</span></button>}
      {returnable && <button data-nav className="btn" onClick={askReturn}><Undo2 size={14} /> Return goods</button>}
      {correctable && <button data-nav className="btn" onClick={askCorrect}><PencilRuler size={14} /> Reverse &amp; correct</button>}
      {reversible && (
        <button data-nav className="btn" onClick={() => {
          const fy = lk?.fiscalYears.find((y) => y.code === p.fyCode);
          const d0 = defaultDate(fy), rv = { date: d0 < doc.invoiceDate ? doc.invoiceDate : d0, reason: "" };
          s.run({
            action: "reverse", title: "Reverse bill?", button: "Reverse", danger: true, payload: rv,
            body: (
              <div className="space-y-2">
                <p>Reverse <b className="font-mono">{doc.invoiceNumber}</b>? A reversal bill and a reversing voucher are posted; the original stays on record.</p>
                <label className="block text-[12px]">Reversal date<DateHolder initial={rv.date} calendar={p.calendar} onChange={(v) => { rv.date = v; }} /></label>
                <label className="block text-[12px]">Reason<input defaultValue="" maxLength={200} onChange={(e) => { rv.reason = e.target.value; }} className="fld mt-0.5" /></label>
              </div>
            ),
            done: (d) => `Reversed ${d.invoiceNumber}`,
          });
        }}><RotateCcw size={14} /> Reverse</button>
      )}
    </>
  );

  const notice = doc && (
    <div className="mx-5 mt-3 space-y-1">
      {state === "POSTED" && <p className="text-[12px] rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900">Posted{doc.journalVoucher ? <> as voucher <b className="font-mono">{doc.journalVoucher.voucherNumber}</b> dated {doc.journalVoucher.voucherDate}</> : ""}. A posted bill cannot be edited; reverse it to correct it.</p>}
      {state === "REVERSED" && <p className="text-[12px] rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">Reversed by <b className="font-mono">{doc.reversedBy?.invoiceNumber}</b>.</p>}
      {state === "RETURN" && <p className="text-[12px] rounded-lg border border-cobalt-200 bg-cobalt-50 px-2 py-2 text-cobalt-800">Purchase return (debit note) against <b className="font-mono">{doc.returnOf?.invoiceNumber}</b>. Reverse it if it was made by mistake.</p>}
      {state === "POSTED" && (doc.returns ?? []).length > 0 && <p className="text-[12px] rounded-lg border border-cobalt-200 bg-cobalt-50 px-3 py-2 text-cobalt-800">Goods returned on this bill: {(doc.returns as any[]).map((r) => `${r.invoiceNumber} (${money(r.totalAmount)})`).join(", ")}.</p>}
      {state === "REVERSAL" && <p className="text-[12px] rounded-lg border border-cobalt-200 bg-cobalt-50 px-3 py-2 text-cobalt-800">This is the reversal of <b className="font-mono">{doc.reversalOf?.invoiceNumber}</b>.</p>}
    </div>
  );

  if (!f || !lk) {
    return (
      <>
        <section data-purchase-document className="grid min-h-0 flex-1 place-items-center text-slate-500">Loading…</section>
        {s.dialog && <Dialog spec={s.dialog} onClose={() => s.setDialog(null)} />}
      </>
    );
  }

  // "Header completed": nothing outside the lines, terms and import details is still failing validation.
  const headerDone = Object.entries(cfg.validate(f, lk)).every(([key, message]) => !message || /^(L\.|T\.|imp\.)/.test(key) || key === "lines" || key === "terms");
  const autoImport = f.invoiceType === "IMPORT" && !ro && headerDone && !importAutoOpened.current && importFilled(f.imp) === 0;
  const focusSave = () => window.setTimeout(() => document.querySelector<HTMLElement>("[data-save-button]:not(:disabled)")?.focus(), 40);
  const onFormKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (e.key === "Enter" && target.getAttribute("data-field") === "remarks" && !e.nativeEvent.isComposing && !e.altKey && !e.metaKey) {
      if (e.shiftKey && !e.ctrlKey) return; // Shift+Enter: the textarea adds a new line
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      // Enter goes on with the flow: header terms when the company has any (closing them lands on Save), otherwise straight to Save
      if (!ro && hasHeaderTerms) T.open({ scope: "header", continueAfterApply: focusSave }); else focusSave();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && headerDone && target.closest("[data-bill-header-field]")) {
      const headerFields = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("[data-bill-header-field]"));
      const usable = (field: HTMLElement) => Array.from(field.querySelectorAll<HTMLElement>("input, select, textarea, button, [tabindex]:not([tabindex='-1'])"))
        .some((el) => !("disabled" in el && (el as HTMLInputElement).disabled) && el.getClientRects().length > 0);
      const last = [...headerFields].reverse().find(usable);
      if (target.closest("[data-bill-header-field]") === last) {
        e.preventDefault();
        e.stopPropagation();
        setHdrOff(true);
        const selector = autoImport ? '[data-nav="import-details"]' : '[data-field="L.0.p"]';
        window.setTimeout(() => document.querySelector<HTMLElement>(`${selector}:not(:disabled)`)?.focus(), 50);
        return;
      }
    }
    formEnterKey(e);
  };
  const closeImport = async (discardChanges = false) => {
    if (discardChanges && !ro && !(await dialog.confirm("Discard the import-detail changes that have not been saved to this bill?", {
      title: "Discard import details?", variant: "warning", confirmLabel: "Discard changes", cancelLabel: "Keep editing",
    }))) return;
    const auto = importDlg === "auto";
    setImportDlg(null);
    // after the automatic dialog the flow carries on to the lines; after a manual one the cursor goes back to the button
    window.setTimeout(() => ((auto ? document.querySelector<HTMLElement>('[data-field="L.0.p"]:not(:disabled)') : null) ?? document.querySelector<HTMLElement>('[data-nav="import-details"]'))?.focus(), 40);
  };
  const billBasicAmount = (() => {
    try {
      let total = toMicro(ro && doc ? str(doc.basicAmount) : invoicePreview.basicAmount);
      for (const term of f.terms) {
        if (isBlankTerm(term) || !masters.get(term.termId)?.isProductwise) continue;
        const signed = ro ? T.signedOf(term) : invoicePreview.status === "ready" ? invoicePreview.terms.get(term.key)?.signedAmount : undefined;
        if (signed) total += toMicro(signed);
      }
      return fmt(total, 2);
    } catch { return invoicePreview.basicAmount; }
  })();
  const signedMoney = (value: string) => {
    const formatted = money(value);
    return formatted.startsWith("-") ? `− ${formatted.slice(1)}` : formatted;
  };
  const enteredHeaderTerms = f.terms.filter((term) => !isBlankTerm(term) && !masters.get(term.termId)?.isProductwise);
  const termsTooltip = enteredHeaderTerms.length
    ? enteredHeaderTerms.map((term) => {
      const master = masters.get(term.termId);
      return `${master?.name ?? master?.code ?? term.termId}: ${signedMoney(T.signedOf(term))}`;
    }).join("\n")
    : "No header terms entered.";
  const termsError = s.err("terms");

  return (
    <>
      <section data-purchase-document className="flex min-h-0 min-w-0 flex-1 flex-col">
        {notice && <div className="shrink-0 px-5 pt-3">{notice}</div>}

        <div data-zone="form" onKeyDown={onFormKeyDown} className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {hdrOff ? (
            <div className="flex min-h-9 shrink-0 items-center gap-2 overflow-hidden border-b border-slate-200 bg-slate-50 px-3 text-left text-[12px] text-slate-600">
              <button type="button" data-nav="bill-header-summary" aria-expanded={false} onClick={() => setHdrOff(false)}
                className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden text-left hover:text-cobalt-800">
                <span className="shrink-0 font-semibold text-ink">{vendor?.name ?? "Vendor"}</span><span aria-hidden>·</span>
                <span className="truncate">Inv {doc ? String(doc.invoiceNumber) : f.docNumber || "—"}</span><span aria-hidden>·</span>
                <span className="shrink-0">{p.calendar === "BS" ? (adToBs(f.invoiceDate) ?? f.invoiceDate) || "—" : f.invoiceDate || "—"}</span><span aria-hidden>·</span>
                <span className="shrink-0">{f.invoiceType === "IMPORT" ? "Import" : "Local"}</span><span aria-hidden>·</span>
                <span className="shrink-0">Due {f.dueDate ? (p.calendar === "BS" ? adToBs(f.dueDate) ?? f.dueDate : f.dueDate) : f.dueDays ? `${f.dueDays} days` : "—"}</span>
              </button>
              {f.invoiceType === "IMPORT" && <ImportDetailsButton imp={f.imp} readOnly={ro} autoOpen={autoImport} onOpen={(auto) => { importAutoOpened.current = true; setImportDlg(auto ? "auto" : "manual"); }} />}
              <span className="shrink-0 text-[11px] text-cobalt-700">Alt+Shift+H</span>
            </div>
          ) : (
            <div className="shrink-0 border-b border-slate-200 bg-white">
              <BillHeaderTable wide f={f} lk={lk} doc={doc} readOnly={ro} companyId={p.companyId} branchId={p.branchId} fyCode={p.fyCode} userId={p.userId} calendar={p.calendar}
                err={s.err} patch={s.patch} clearError={s.clearError} costTargets={sourceTargetOpts} mains={mains} duplicate={vendorBills.duplicate}
                onInvoiceType={(type) => { if (type !== "IMPORT") setImportDlg(null); }} challanRows={challans} onPickChallan={pickChallan} />
              {f.invoiceType === "IMPORT" && (
                <div className="shrink-0 border-t border-slate-100 px-2 py-1">
                  <ImportDetailsButton imp={f.imp} readOnly={ro} autoOpen={autoImport} onOpen={(auto) => { importAutoOpened.current = true; setImportDlg(auto ? "auto" : "manual"); }} />
                </div>
              )}
            </div>
          )}

          <div className="flex min-h-0 min-w-0 flex-1"
            onFocusCapture={(e) => { const row = (e.target as HTMLElement).closest<HTMLElement>('[data-grid="lines"] [data-row]'); if (row?.dataset.row !== undefined) setFocusLine(Number(row.dataset.row)); }}>
          <div className="lg-scroll flex min-h-0 min-w-0 flex-1 flex-col overflow-auto [scrollbar-gutter:stable]">
          {/* the lines take whatever height is left */}
          <section aria-label="Lines" className="flex min-h-[240px] flex-1 flex-col [&>.lg-card]:min-h-0 [&>.lg-card]:flex-1 [&>.lg-card]:rounded-none">
            <div className="flex shrink-0 justify-end border-b border-slate-200 bg-white px-2 py-1">
              <button type="button" data-nav="add-line" className="btn h-7 text-[11.5px]" disabled={ro}
                onClick={() => window.dispatchEvent(new Event("namo:bill-add-line"))} title="Add a purchase line (F6)">
                <Plus size={13} /> Add line <span className="kbd">F6</span>
              </button>
            </div>
            <LinesGrid fill kind="bill" hideCols={[...(ec("lineAlt").show ? [] : ["aq", "au"]), ...(ec("lineRate").show ? [] : ["r"]), ...(ec("lineBasicAmount").show ? [] : ["amt"]), ...(ec("lineTerms").show && hasLineTerms ? [] : ["terms", "net"]), ...(ec("lineMore").show ? [] : ["more"])] as ColKey[]} rateEditable={ec("lineRate").edit} amountEditable={ec("lineBasicAmount").show && ec("lineBasicAmount").edit} amountVariance={{ ...ec("lineAmountVariance"), exchangeRate: foreignOn ? f.imp.exchangeRate : "1" }} currency={foreignOn ? f.imp.currencyCode.trim().toUpperCase() : undefined} lines={f.lines} onChange={updateBillLines} lookups={lk} products={products} readOnly={ro} errors={s.errors} calendar={p.calendar} clearError={s.clearError} contextKey={String(p.companyId)} lockProducts
              onOpenTerms={(index, continueAfterApply) => T.open({ scope: "line", lineNumber: T.lineNumberAt(index), lineIndex: index, continueAfterApply })} termSummary={T.lineSummary} />
          </section>
          <div className="shrink-0"><BillRemarksTable f={f} readOnly={ro} companyId={p.companyId} err={s.err} patch={s.patch} /></div>


          </div>

          <RailPanel side="right" label="Purchase context" collapsed={rightOff} onToggle={() => setRightOff((v) => !v)} shortcut="Alt+Shift+S"
            width={rightTab === "vendor" ? vendorWidth : stockWidth}
            onWidthChange={rightTab === "vendor" ? setVendorWidth : setStockWidth}
            className="h-full min-h-0 !rounded-none !border-slate-200">
            <div className="flex min-h-full flex-col">
              <div role="group" aria-label="Purchase context views" className="flex shrink-0 border-b border-slate-200">
                <button type="button" data-nav aria-pressed={rightTab === "vendor"} onClick={() => selectPanel("vendor")} title="Vendor panel; Alt+Shift+V jumps to the vendor field"
                  className={`min-w-0 flex-1 border-b-2 px-1 py-1.5 text-center text-[11.5px] ${rightTab === "vendor" ? "border-cobalt-700 bg-cobalt-50 font-semibold text-cobalt-900" : "border-transparent text-slate-600 hover:bg-slate-50"}`}>
                  <span className="truncate">Vendor</span>
                </button>
                <button type="button" data-nav aria-pressed={rightTab === "stock"} onClick={() => selectPanel("stock")} title="Stock and product details (Alt+Shift+S)"
                  className={`min-w-0 flex-1 border-b-2 px-1 py-1.5 text-center text-[11.5px] ${rightTab === "stock" ? "border-cobalt-700 bg-cobalt-50 font-semibold text-cobalt-900" : "border-transparent text-slate-600 hover:bg-slate-50"}`}>
                  <span className="truncate">Stock</span>
                </button>
                <button type="button" data-nav aria-pressed={ledgerPeek} onClick={toggleLedgerPeek} title="Vendor ledger peek window (Alt+Shift+G; press again or Esc to close)"
                  className={`min-w-0 flex-1 border-b-2 px-1 py-1.5 text-center text-[11.5px] ${ledgerPeek ? "border-cobalt-700 bg-cobalt-50 font-semibold text-cobalt-900" : "border-transparent text-slate-600 hover:bg-slate-50"}`}>
                  <span className="truncate">Ledger</span>
                </button>
              </div>
              {rightTab === "vendor" ? <div className="min-h-0 flex-1">
                {vendor && (
                  <div className="space-y-0.5 border-b border-slate-200 px-2 py-1.5 text-[12px]">
                    <div className="truncate font-semibold text-ink" title={vendor.name}>{vendor.name}</div>
                    {vendor.paymentTermDays != null && <div className="flex justify-between text-slate-600"><span>Payment terms</span><span>{vendor.paymentTermDays} days</span></div>}
                    {vendor.creditLimit && <div className="flex justify-between text-slate-600"><span>Credit limit</span><span className="tabular-nums">{money(vendor.creditLimit)}</span></div>}
                  </div>
                )}
                <div className="[&_.lg-card-head]:hidden [&_.lg-card]:rounded-none [&_.lg-card]:border-0">
                  <VendorBillsTable lookups={lk} vendorGLId={f.vendorGLId} vendorBills={vendorBills} doc={doc} companyId={p.companyId} userId={p.userId} calendar={p.calendar} onOpenBill={p.onOpenBill} />
                </div>
                {doc && <BillCostReconciliation doc={doc} onOpenBill={p.onOpenBill} onOpenAssessment={p.onOpenAssessment} />}
              </div> : <div className="min-h-0 flex-1 [&>div]:!px-2 [&>div]:!py-1.5">
                <ProductInfoPanel lookups={lk} productId={focusProduct} info={productInfo} calendar={p.calendar} currentRate={f.invoiceType === "IMPORT" && f.imp.currencyCode && f.imp.currencyCode.toUpperCase() !== "NPR" ? "" : f.lines[focusLine]?.rate ?? ""} />
              </div>}
            </div>
          </RailPanel>
          </div>
        </div>

        <footer className="tape flex shrink-0 flex-wrap items-center justify-between gap-x-5 gap-y-2 px-5 py-3">
          <div className="min-w-0 flex-1">
            <PurchaseInvoiceTotals compact summaryOnly hideTerms={!hasHeaderTerms} basicAmountOverride={billBasicAmount} preview={invoicePreview} savedDoc={doc} readOnly={ro} hasLines={liveLines > 0}
              termsAction={<button type="button" data-nav="header-terms" onClick={() => T.open({ scope: "header" })} title={`F8 · ${termsTooltip}`}
                aria-label={`${ro ? "View terms" : "Net terms"}, ${signedMoney(T.header.amount)}. F8 opens header terms.`}
                className={`flex flex-col items-start text-left ${termsError ? "text-rose-300 hover:text-rose-200" : "text-white hover:text-brass"}`}>
                <span className="flex items-center gap-2 text-[12px] font-medium text-white/65">{ro ? "View terms" : "Net terms"}{termsError && <span className="font-semibold text-rose-300">Required</span>}</span>
                <span className="flex items-center gap-2 text-[15px] font-semibold leading-tight tabular-nums">{signedMoney(T.header.amount)} <span className="kbd">F8</span></span>
              </button>} />
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
            {canNetCost && <button data-nav data-net-cost-button type="button" className="btn" onClick={() => setNetOpen(true)} title="Product-wise net cost: rate after line terms and after header terms, VAT left out (as saved)">Net cost <span className="kbd">Alt+Shift+N</span></button>}
            {!ro ? (
              <>
                <button data-nav data-save-button className="btn btn-primary" disabled={s.saving} onClick={() => void s.save()}><Save size={14} /> {s.mode === "edit" ? "Update" : "Save"} <span className="kbd">Ctrl+S</span></button>
                <button data-nav className="btn" onClick={() => (doc ? s.cancel() : s.guard(() => p.onClose(p.tabId)))}><X size={14} /> Cancel {doc && <span className="kbd">Esc</span>}</button>
              </>
            ) : (
              <>
                <button data-nav className="btn" onClick={() => p.onNew()}><Plus size={14} /> New <span className="kbd">F3</span></button>
                <button data-nav className="btn" disabled={!doc || !cfg.editable(doc)} onClick={s.edit}><Pencil size={14} /> Edit <span className="kbd">F2</span></button>
                <button data-nav className="btn" disabled={!doc || !cfg.deletable(doc)} onClick={s.askDelete}><Trash2 size={14} /> Delete <span className="kbd">Ctrl+Del</span></button>
                {actions && <><span className="tape-sep mx-1" />{actions}</>}
              </>
            )}
          </div>
        </footer>
      </section>

      {T.node}
      {ledgerPeek && createPortal(
        <aside aria-label="Vendor ledger peek" data-ledger-peek
          className="fixed bottom-20 right-4 z-[70] flex h-[min(68vh,560px)] w-[min(640px,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-slate-300 bg-white shadow-2xl shadow-slate-900/25 ring-1 ring-slate-900/5">
          <header className="flex h-10 shrink-0 items-center justify-between gap-2 bg-slate-900 px-3.5 text-white">
            <div className="min-w-0 truncate text-[13px] font-semibold">Vendor ledger{vendor ? <span className="font-normal text-slate-300"> · {vendor.name}</span> : null}</div>
            <div className="flex shrink-0 items-center gap-2 text-[10px] text-slate-300">
              <kbd className="rounded border border-white/20 px-1 py-0.5">Alt+Shift+G</kbd><kbd className="rounded border border-white/20 px-1 py-0.5">Esc</kbd>
              <button type="button" onClick={() => closeLedgerPeek(true)} aria-label="Close vendor ledger" className="grid h-7 w-7 place-items-center rounded hover:bg-white/10"><X size={16} /></button>
            </div>
          </header>
          <div className="min-h-0 flex-1 overflow-auto [&>div]:!px-2 [&>div]:!py-1.5">
            <VendorLedgerPeek companyId={p.companyId} branchId={p.branchId} branchName={p.branchName} fiscalYear={ledgerFiscalYear} date={f.invoiceDate} vendorGLId={f.vendorGLId} subLedgerId={f.subLedgerId} calendar={p.calendar} />
          </div>
        </aside>,
        document.body,
      )}
      {netOpen && doc && <NetCostingDialog doc={doc} onClose={() => { setNetOpen(false); window.setTimeout(() => document.querySelector<HTMLElement>('[data-net-cost-button]')?.focus(), 40); }} />}
      {importDlg && (
        <ImportDetailsDialog imp={f.imp} readOnly={ro} calendar={p.calendar} err={s.err} onClose={closeImport}
          onSave={(imp) => { s.patch({ imp }); s.clearError(...IMPORT_FIELDS.map((k) => `imp.${k.key}`)); void closeImport(); }} />
      )}
      {s.dialog && <Dialog spec={s.dialog} onClose={() => s.setDialog(null)} />}
      {s.help && <ShortcutsOverlay onClose={() => s.setHelp(false)} shortcuts={HELP} />}
    </>
  );
}

// A date field for the confirm dialogs (reverse / reverse & correct): their payload is a plain object, so the field keeps its own state.
function DateHolder({ initial, calendar, onChange }: { initial: string; calendar: "BS" | "AD"; onChange: (ad: string) => void }) {
  const [v, setV] = useState(initial);
  return <span className="mt-0.5 block" data-af><DateInput fieldName="reversalDate" value={v} calendar={calendar} hasError={v.startsWith("?")} onBlurField={() => {}}
    onChange={(next) => { setV(next); onChange(next.startsWith("?") ? next.slice(1).replace(/\./g, "-") : next); }} /></span>;
}
