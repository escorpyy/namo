import { NarrationInput } from "../../components/NarrationInput";
import { takeRecord } from "../../lib/recordView";
import { Fragment, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { Copy, Download, FileCheck2, Pencil, Plus, RotateCcw, Save, Trash2, X } from "lucide-react";
import { ApiError, importAssessmentApi, type ImportAssessmentPreview, type ImportAssessmentTermInput, type PLookups } from "../../api";
import { DateInput } from "../../components/DateInput";
import { useDialog } from "../../components/Dialog";
import { ShortcutsOverlay } from "../../components/ShortcutsOverlay";
import { MasterReferencePicker, type ReferenceOption } from "../../components/MasterReferencePicker";
import { useGridRows } from "../../components/table/useGridRows";
import { fillDownRows } from "../../lib/tableKinds";
import { LedgerTab } from "../../components/purchase/AssessmentLedgerTab";
import { MatrixTab } from "../../components/purchase/AssessmentMatrixTab";
import { ProductsTab } from "../../components/purchase/AssessmentProductsTab";
import { AssessmentInsights, AssessmentSummary } from "../../components/purchase/AssessmentPanels";
import { CountStrip, EntryFrame, HField, HeaderSummary, WideHeader, useEntryShell } from "../../components/purchase/EntryShell";
import { ProductInfoPanel, useProductInfo } from "../../components/purchase/ProductInfo";
import { VendorLedgerPeek } from "../../components/purchase/VendorLedgerPeek";
import { adToBs } from "../../lib/nepaliDate";
import { EmptyPanel, usePanelState } from "../../components/purchase/BillPanels";
import { focusStep, money, Pill } from "../../components/purchase/Bits";
import { VENDOR_PARTY } from "../../components/purchase/HeadFields";
import { allocationCsv, openAssessmentsFor, readiness } from "../../lib/assessmentInsights";
import {
  allocationsByTerm, buildMatrix, cents, ledgerCheck, lineId, manualGapCents, manualSeed,
  type LedgerCheckTerm, type PreviewLineLike,
} from "../../lib/assessmentTabs";
import { defaultDate } from "../../lib/purchaseForm";
import { formatImportCost } from "../../../shared/import-costing";
import { toMicro } from "../../../shared/purchase-calculation";
import type { PurchaseScreenProps } from "./PurchaseOrderScreen";

type Basis = "VALUE" | "QUANTITY";
type AssessmentTerm = {
  key: string; termId: string; calcType: "PERCENT" | "AMOUNT"; rate: string; inputAmount: string; allocationBasis: Basis;
  capitalizable: boolean; isOverridden: boolean; overrideAmount: string; againstLedgerId: string; againstSubLedgerId: string;
  allocationMode: "AUTO" | "MANUAL"; manual: Record<string, string>;
  inVatBase: boolean; // import only: customs charged VAT on this charge
};
// splitMode SAME: one split (sameBasis) for every charge and no split column; DIFFERENT: each charge has its own, starting from its term master.
export type Form = { importBillId: string; assessmentDate: string; referenceNo: string; remarks: string; splitMode: "SAME" | "DIFFERENT"; sameBasis: Basis; terms: AssessmentTerm[]; exemptLineIds: number[] };
const ASSESSMENT_HELP: [string, string][] = [
  ["Enter / Shift+Enter", "Next / previous field"],
  ["Ctrl+← / Ctrl+→", "Previous / next section (Charge terms, Product-wise, Full matrix, Ledger check)"],
  ["Ctrl+S", "Save draft"],
  ["F2", "Edit the draft"],
  ["F3", "New assessment in a new tab"],
  ["F6", "Add a charge"],
  ["Product-wise: ↑ / ↓, Enter", "Move between products / open its charges"],
  ["In a product's charges: Enter, PgUp / PgDn, Esc", "Next amount / previous or next product / close"],
  ["Alt+1 / Alt+2", "Focus the sidebar / the form"],
  ["Alt+[ / Alt+] / Alt+\\", "Left panel / right panel / both"],
  ["Alt+Shift+H", "Fold / unfold the header"],
  ["Alt+Shift+V / Alt+Shift+L", "Goods bill field / first charge"],
  ["Alt+Shift+S / Alt+Shift+G", "Vendor and stock panel / vendor ledger peek (Esc closes)"],
  ["Alt+, / Alt+.", "Previous / next workspace tab"],
  ["Esc", "Cancel editing / close"],
  ["F1 / ?", "This help"],
];
type WorkTab = "charges" | "products" | "matrix" | "ledger";
const WORK_TABS: [WorkTab, string][] = [["charges", "Charge terms"], ["products", "Product-wise"], ["matrix", "Full matrix"], ["ledger", "Ledger check"]];
type Doc = Record<string, any> & { id: number; isPosted: boolean; state: string; terms: Record<string, any>[] };
export type ImportOption = Record<string, any> & { id: number; invoiceNumber: string; invoiceDate: string };
// What a tab keeps of its assessment so it can be put back when the user returns to it (the workspace shows one entry at a time).
export interface AssessmentSnapshot { doc: Doc | null; form: Form; editing: boolean; preview: ImportAssessmentPreview | null; workTab?: WorkTab; baseSig: string; message: string }

// One assessment, open in one tab of the cost assessment workspace. The workspace owns the lookups, the goods bills and the list.
export interface AssessmentEntryProps extends PurchaseScreenProps {
  tabId: number;
  lookups: PLookups;
  imports: ImportOption[];
  assessments: Record<string, any>[];
  docId: number | null;
  initialForm?: Form;
  snapRef: MutableRefObject<AssessmentSnapshot | null>;
  onMeta: (tabId: number, meta: { title: string; dirty: boolean; docId: number | null }) => void;
  onNew: (prefill?: Form) => void;
  onClose: (tabId: number) => void;
  onChanged: () => void;
}
const HEADER_KEYS = new Set(["importBillId", "assessmentDate"]);

const fieldClass = "fld min-w-0";
// Ctrl+D on a charge copies these from the charge above (never its key, and never a hand-made product split: that belongs to one charge).
const CHARGE_FILL: (keyof AssessmentTerm)[] = ["termId", "calcType", "rate", "inputAmount", "allocationBasis", "capitalizable", "isOverridden", "overrideAmount", "againstLedgerId", "againstSubLedgerId", "inVatBase"];
export const blankTerm = (): AssessmentTerm => ({
  key: Math.random().toString(36).slice(2), termId: "", calcType: "AMOUNT", rate: "", inputAmount: "", allocationBasis: "VALUE",
  capitalizable: true, isOverridden: false, overrideAmount: "", againstLedgerId: "", againstSubLedgerId: "", allocationMode: "AUTO", manual: {}, inVatBase: true,
});
export const defaultCostingTerms = (l: PLookups, sameBasis: Basis = "VALUE"): AssessmentTerm[] => (l.terms ?? [])
  .filter((t: any) => t.category === "COSTING" && t.isActive !== false)
  .slice()
  .sort((a: any, b: any) => Number(a.sequence ?? 0) - Number(b.sequence ?? 0) || Number(a.id) - Number(b.id))
  .map((m: any) => ({
    ...blankTerm(), termId: String(m.id), calcType: (m.defaultCalcType as AssessmentTerm["calcType"]) || "AMOUNT",
    rate: m.defaultCalcType === "PERCENT" ? String(m.defaultValue ?? "0") : "", inputAmount: m.defaultCalcType === "AMOUNT" ? String(m.defaultValue ?? "0") : "",
    allocationBasis: sameBasis, capitalizable: m.affectsStockValue !== false,
    againstLedgerId: m.defaultAgainstLedgerId ? String(m.defaultAgainstLedgerId) : "",
  }));
const isVatTerm = (m: any) => m?.vatTreatment === "INPUT_VAT" || m?.vatTreatment === "IMPORT_INPUT_VAT";
const safeMoney = (v: unknown) => { try { return formatImportCost(toMicro(String(v ?? "0")), 2); } catch { return "0.00"; } };
export const asForm = (d: Doc): Form => {
  const terms: AssessmentTerm[] = (d.terms ?? []).map((t: any) => ({
    key: String(t.id ?? Math.random()), termId: String(t.termId), calcType: t.calcType ?? "AMOUNT", rate: t.rate ?? "", inputAmount: t.inputAmount ?? "",
    allocationBasis: t.allocationBasis === "QUANTITY" ? "QUANTITY" : "VALUE", capitalizable: !!t.capitalizable, isOverridden: !!t.isOverridden,
    overrideAmount: t.overrideAmount ?? "", againstLedgerId: t.againstLedgerId ? String(t.againstLedgerId) : "", againstSubLedgerId: t.againstSubLedgerId ? String(t.againstSubLedgerId) : "",
    allocationMode: t.allocationMode === "MANUAL" ? "MANUAL" : "AUTO",
    inVatBase: t.inVatBase !== false,
    manual: Object.fromEntries((t.manualAmounts ?? []).map((m: any) => [String(m.purchaseBillLineId), String(m.amount)])),
  }));
  // The split mode is not stored: charges that all split the same way reopen as "same for all", otherwise each keeps its own.
  const bases = new Set(terms.map((t) => t.allocationBasis));
  return {
    importBillId: String(d.importBillId ?? ""), assessmentDate: String(d.assessmentDate ?? "").slice(0, 10), referenceNo: d.referenceNo ?? "", remarks: d.remarks ?? "",
    splitMode: bases.size > 1 ? "DIFFERENT" : "SAME", sameBasis: bases.size === 1 ? [...bases][0] : "VALUE", terms, exemptLineIds: [...(d.exemptLineIds ?? [])].map(Number).sort((a, b) => a - b),
  };
};

export const blankForm = (l: PLookups, fyCode: string): Form => {
  const terms = defaultCostingTerms(l);
  return { importBillId: "", assessmentDate: defaultDate(l.fiscalYears.find((y) => y.code === fyCode)), referenceNo: "", remarks: "", splitMode: "SAME", sameBasis: "VALUE", terms: terms.length ? terms : [blankTerm()], exemptLineIds: [] };
};
const chargeValue = (t: AssessmentTerm) => (t.isOverridden ? t.overrideAmount : t.calcType === "PERCENT" ? t.rate : t.inputAmount).trim();

// What the VAT register will show for this import, and a warning when the VAT typed from the customs paper is off by more than rounding.
function VatStrip({ vat }: { vat: { taxableValue: string; exemptValue: string; enteredTax: string; warning: string | null; goodsCounted: boolean; hasVatTerm: boolean } }) {
  return (
    <div role="group" aria-label="VAT register values" className="shrink-0 border-t border-slate-200 bg-slate-50 px-3 py-1.5 text-[12px]">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
        <span className="font-semibold text-slate-600">VAT register</span>
        {vat.goodsCounted && vat.hasVatTerm && <span className="text-slate-500">Goods already declared by an earlier assessment; only new charges count here.</span>}
        <span>Exempted value <b className="tabular-nums text-ink">{safeMoney(vat.exemptValue)}</b></span>
        <span>Taxable value <b className="tabular-nums text-ink">{safeMoney(vat.taxableValue)}</b></span>
        <span>Import VAT <b className="tabular-nums text-ink">{safeMoney(vat.enteredTax)}</b></span>
      </div>
      {vat.warning && <p className="mt-0.5 font-semibold text-amber-700" role="alert">{vat.warning}</p>}
    </div>
  );
}

export default function ImportCostAssessmentEntry(p: AssessmentEntryProps) {
  const { lookups, imports } = p;
  const restored = useRef(p.snapRef.current);
  const [fetched] = useState(() => (restored.current ? undefined : takeRecord<{ document: Doc }>(p.docId)?.document));
  const first = useRef<Form | null>(restored.current ? null : p.docId ? null : p.initialForm ?? blankForm(lookups, p.fyCode));
  const [doc, setDoc] = useState<Doc | null>(restored.current?.doc ?? fetched ?? null);
  const [form, setForm] = useState<Form | null>(restored.current?.form ?? (fetched ? asForm(fetched) : first.current));
  const [editing, setEditing] = useState(restored.current?.editing ?? !p.docId);
  const [workTab, setWorkTab] = useState<WorkTab>(restored.current?.workTab ?? "charges");
  const [preview, setPreview] = useState<ImportAssessmentPreview | null>(restored.current?.preview ?? fetched?.preview ?? null);
  const [previewError, setPreviewError] = useState("");
  const [previewPending, setPreviewPending] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(restored.current?.message ?? (fetched ? `Opened assessment ${fetched.assessmentNumber}` : p.docId ? "Loading…" : "New cost assessment"));
  const dlg = useDialog();
  // setMessage keeps the text in the header; a warning or an error also stops the person with a dialog.
  const alertUser = (text: string, kind: "warn" | "err" = "err", title?: string) => {
    setMessage(text);
    void (kind === "err" ? dlg.error(text, { title }) : dlg.warning(text, { title }));
  };
  const [leftCollapsed, toggleLeft] = usePanelState("assessment-left-collapsed");
  const [splitOpen, setSplitOpen] = useState(false);
  const [focusedChargeRow, setFocusedChargeRow] = useState<number | null>(null);
  const [chargeRowHeight, setChargeRowHeight] = useState(38);
  const [chargeWidths, setChargeWidths] = useState<Record<string, number>>({ row: 30, term: 120, calc: 84, amount: 108, split: 100, own: 118, against: 120, sign: 42, stock: 72, calculated: 78, vat: 66, remove: 34 });
  const chargeResize = useRef<{ kind: "column" | "row"; key?: string; start: number; value: number } | null>(null);
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const r = chargeResize.current;
      if (!r) return;
      if (r.kind === "row") setChargeRowHeight(Math.max(30, Math.min(120, r.value + e.clientY - r.start)));
      else if (r.key) setChargeWidths((cur) => ({ ...cur, [r.key!]: Math.max(34, Math.min(360, r.value + e.clientX - r.start)) }));
    };
    const up = () => { chargeResize.current = null; document.body.style.cursor = ""; };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  }, []);
  const startChargeColumnResize = (key: string, e: React.PointerEvent) => {
    e.preventDefault(); e.stopPropagation(); chargeResize.current = { kind: "column", key, start: e.clientX, value: chargeWidths[key] ?? 80 }; document.body.style.cursor = "col-resize";
  };
  const startChargeRowResize = (e: React.PointerEvent) => {
    e.preventDefault(); e.stopPropagation(); chargeResize.current = { kind: "row", start: e.clientY, value: chargeRowHeight }; document.body.style.cursor = "row-resize";
  };
  // the same shell as the purchase bill: folding header, Vendor / Stock panel, vendor ledger peek (the goods bill field is the party field)
  const shell = useEntryShell({ storageKey: "assessment", docId: doc?.id, errors, partyField: "importBillId", firstLine: '[data-field="terms.0.termId"]', rightPanelWidth: 280 });
  // the Stock tab follows the product row the cursor is on in the Product-wise tab
  const [focusedProductCode, setFocusedProductCode] = useState("");
  const focusedProductId = String(lookups.products.find((x) => x.code === focusedProductCode)?.id ?? "");
  const productInfo = useProductInfo(p.companyId, p.branchId, focusedProductId);
  const baseSig = useRef(restored.current?.baseSig ?? (fetched ? JSON.stringify(asForm(fetched)) : first.current ? JSON.stringify(first.current) : ""));
  const seq = useRef(0);
  const dirty = !!form && editing && JSON.stringify(form) !== baseSig.current;

  // open a saved assessment in this tab
  useEffect(() => {
    if (restored.current || fetched || !p.docId) return;
    let live = true;
    importAssessmentApi.get(p.docId, p.companyId).then((r) => {
      if (!live) return;
      const d = r.document as Doc;
      setDoc(d); setForm(asForm(d)); setEditing(false); setPreview(d.preview ?? null); baseSig.current = JSON.stringify(asForm(d));
      setMessage(`Opened assessment ${d.assessmentNumber}`);
    }).catch((e: Error) => live && alertUser(e.message, "err", "Could not open the assessment"));
    return () => { live = false; };
  }, []);

  // what the workspace and the next visit to this tab need to know
  useEffect(() => { p.onMeta(p.tabId, { title: doc ? String(doc.assessmentNumber) : "New assessment", dirty, docId: doc?.id ?? p.docId ?? null }); }, [doc?.assessmentNumber, doc?.id, dirty, p.tabId]);
  useEffect(() => { if (form) p.snapRef.current = { doc, form, editing, preview, workTab, baseSig: baseSig.current, message }; });
  useEffect(() => {
    p.setStatus({
      mode: editing ? doc ? "edit" : "new" : "view", count: p.assessments.length, shown: p.assessments.length, message, kind: "info",
      hints: ["Enter Next", "Ctrl+S Save", "F3 New tab", "F2 Edit", "F6 Add charge", "Ctrl+←/→ Sections", "Alt+1/2 Focus", "Alt+[ ] Panels", "Alt+, . Tabs", "F1 Help"],
    });
  }, [editing, doc, p.assessments.length, message, p.setStatus]);
  useEffect(() => { if (p.externalMessage) setMessage(p.externalMessage.text); }, [p.externalMessage]);

  const masters = lookups.terms ?? [];
  const termById = useMemo(() => new Map(masters.map((t) => [String(t.id), t])), [masters]);
  const termOptions: ReferenceOption[] = useMemo(
    () => masters.filter((t: any) => t.category === "COSTING" && t.isActive !== false).slice().sort((a: any, b: any) => Number(a.sequence ?? 0) - Number(b.sequence ?? 0) || Number(a.id) - Number(b.id)).map((t: any) => ({
      value: String(t.id), label: t.name, code: t.code, name: t.name,
      detail: `${t.category} · ${t.nature ?? "charge"}${t.distributeToLines ? " · normally capitalized" : ""}`, isActive: t.isActive,
    })),
    [masters],
  );
  const importOptions: ReferenceOption[] = useMemo(
    () => imports.map((b) => {
      const vendorName = lookups.vendors.find((v) => String(v.id) === String(b.vendorGLId))?.name ?? "";
      return {
        value: String(b.id), label: `${b.invoiceNumber} — ${String(b.invoiceDate).slice(0, 10)}`, code: b.invoiceNumber, name: b.invoiceNumber, searchText: vendorName,
        detail: [vendorName, `${safeMoney(b.cifValue)} ${b.invoiceType === "IMPORT" ? "CIF" : "base value"}`, `${b.lines?.length ?? 0} product lines`].filter(Boolean).join(" · "), isActive: true,
      };
    }),
    [imports, lookups.vendors],
  );
  // Against ledger: cash / bank / party ledgers by name (codes stay searchable), never the charge's own ledger. Sub-ledgers follow the chosen ledger.
  const againstOptions = (ownLedgerId: unknown): ReferenceOption[] => (lookups.vendors ?? [])
    .filter((l) => l.isActive && String(l.id) !== String(ownLedgerId ?? ""))
    .map((l) => ({ value: String(l.id), label: l.name, code: l.code, name: l.name, detail: l.isCashOrBank ? "Cash / bank" : l.glType === "BOTH" ? "Vendor and customer" : l.glType === "VENDOR" ? "Vendor" : "Ledger", isActive: l.isActive }));
  const subOptions = (ledgerId: string): ReferenceOption[] => (lookups.subLedgers ?? [])
    .filter((x) => String(x.generalLedgerId) === ledgerId)
    .map((x) => ({ value: String(x.id), label: x.name, code: x.code, name: x.name, detail: "Sub ledger", isActive: x.isActive }));
  const selectedImport = imports.find((b) => String(b.id) === form?.importBillId);
  const isImport = selectedImport?.invoiceType === "IMPORT";

  const requestTerms = (f: Form): ImportAssessmentTermInput[] => f.terms.filter((t) => t.termId).map((t) => ({
    termId: Number(t.termId), calcType: t.calcType, rate: t.calcType === "PERCENT" ? t.rate : undefined,
    inputAmount: t.calcType === "AMOUNT" ? t.inputAmount : undefined, isOverridden: t.isOverridden,
    overrideAmount: t.isOverridden ? t.overrideAmount : undefined, allocationBasis: t.allocationBasis, capitalizable: t.capitalizable,
    againstLedgerId: t.againstLedgerId ? Number(t.againstLedgerId) : null,
    againstSubLedgerId: t.againstSubLedgerId ? Number(t.againstSubLedgerId) : null,
    inVatBase: t.inVatBase,
    allocationMode: t.capitalizable ? t.allocationMode : "AUTO",
    manualAmounts: t.capitalizable && t.allocationMode === "MANUAL"
      ? Object.entries(t.manual).map(([line, amount]) => ({ purchaseBillLineId: Number(line), amount: amount.endsWith(".") ? amount.slice(0, -1) : amount })).filter((m) => m.amount !== "" && m.amount !== ".")
      : undefined,
  }));

  useEffect(() => {
    const ticket = ++seq.current;
    if (!editing || !form?.importBillId) {
      setPreviewPending(false);
      if (!editing && doc?.preview) setPreview(doc.preview);
      else if (editing) { setPreview(null); setPreviewError(""); }
      return;
    }
    setPreviewPending(true);
    const timer = window.setTimeout(async () => {
      try {
        const r = await importAssessmentApi.preview({ companyId: p.companyId, branchId: p.branchId, importBillId: Number(form.importBillId), terms: requestTerms(form), exemptLineIds: form.exemptLineIds });
        if (ticket === seq.current) { setPreview(r.preview); setPreviewError(""); setPreviewPending(false); }
      } catch (e) { if (ticket === seq.current) { setPreview(null); setPreviewError((e as Error).message); setPreviewPending(false); } }
    }, 180);
    return () => { clearTimeout(timer); };
  }, [editing, form, p.companyId, p.branchId, doc]);

  const focusLater = (selector: string, ms = 60) => window.setTimeout(() => document.querySelector<HTMLElement>(selector)?.focus(), ms);
  // A new tab for a new assessment, or for a copy that keeps this one's charges. The goods bill is left to choose, and product-wise typed amounts are
  // reset to automatic because they belong to the original bill's lines.
  const startCopy = () => {
    if (!doc) return;
    const source = asForm(doc);
    p.onNew({
      ...blankForm(lookups, p.fyCode), splitMode: source.splitMode, sameBasis: source.sameBasis,
      terms: source.terms.length ? source.terms.map((t) => ({ ...t, key: Math.random().toString(36).slice(2), allocationMode: "AUTO" as const, manual: {} })) : [blankTerm()],
    });
  };
  const updateTerm = (index: number, patch: Partial<AssessmentTerm>) => {
    if (!form) return;
    applyLive({ ...form, terms: form.terms.map((t, i) => i === index ? { ...t, ...patch } : t) }, "terms");
  };
  const addCharge = () => {
    if (!form || !editing || busy) return;
    const selected = focusedChargeRow ?? chargeRows.rowSel;
    const insertAt = selected == null ? form.terms.length : Math.min(form.terms.length, selected + 1);
    setWorkTab("charges");
    applyLive({ ...form, terms: [...form.terms.slice(0, insertAt), blankTerm(), ...form.terms.slice(insertAt)] }, "terms");
    setFocusedChargeRow(insertAt);
    focusLater(`[data-field="terms.${insertAt}.termId"]`, 0);
  };
  const masterBasis = (id: string): Basis | null => { const b = (termById.get(id) as any)?.allocationBasis; return b === "QUANTITY" || b === "VALUE" ? b : null; };
  // Split mode: SAME gives every charge one split; DIFFERENT starts each charge from its term master and lets the user change it per charge.
  const setSplitMode = (mode: Form["splitMode"]) => form && applyLive({
    ...form, splitMode: mode,
    terms: form.terms.map((t) => ({ ...t, allocationBasis: mode === "SAME" ? form.sameBasis : (t.termId ? masterBasis(t.termId) ?? t.allocationBasis : t.allocationBasis) })),
  }, "terms");
  const setSameBasis = (basis: Basis) => form && applyLive({ ...form, sameBasis: basis, terms: form.terms.map((t) => ({ ...t, allocationBasis: basis })) }, "terms");
  const selectTerm = (i: number, id: string) => {
    const m: any = termById.get(id);
    const against = m?.lastAgainstLedgerId ?? m?.defaultAgainstLedgerId;
    updateTerm(i, {
      termId: id,
      calcType: (m?.defaultCalcType as AssessmentTerm["calcType"]) || "AMOUNT",
      rate: m?.defaultCalcType === "PERCENT" ? String(m?.defaultValue ?? "0") : "",
      inputAmount: m?.defaultCalcType === "AMOUNT" ? String(m?.defaultValue ?? "0") : "",
      capitalizable: m?.affectsStockValue !== false,
      allocationBasis: form?.splitMode === "SAME" ? form.sameBasis : masterBasis(id) ?? "VALUE",
      againstLedgerId: against ? String(against) : "",
      againstSubLedgerId: "",
      allocationMode: "AUTO",
      manual: {},
    });
  };

  // Charges table, row mode: click the row number, Delete removes the charge, Ctrl+D copies the one above (see components/table/useGridRows).
  const chargeRows = useGridRows({
    count: form?.terms.length ?? 0, readOnly: !editing || busy,
    firstCell: (grid, r) => grid.querySelector<HTMLElement>(`[data-field="terms.${r}.termId"]:not(:disabled)`),
    cellOf: (el) => { const m = /^terms\.(\d+)\.(\w+)$/.exec(el.getAttribute("data-field") ?? ""); return m ? { row: Number(m[1]), col: m[2] } : null; },
    onRemove: (r) => setForm((f) => (f && f.terms.length > 1 ? { ...f, terms: f.terms.filter((_, n) => n !== r) } : f)),
    // Enter / Shift+Enter walk the cells; adding a charge is deliberate via the Add button.
    cellSelector: '[data-field^="terms."]', fieldOf: (r, c) => `terms.${r}.${c}`, endOfRow: "continue",
    leave: (el, dir) => focusStep(el, dir),
    onFillRow: (r) => setForm((f) => {
      const next = f && fillDownRows(f.terms, [r], CHARGE_FILL);
      return f && next ? { ...f, terms: next.map((t, n) => (n === r ? { ...t, allocationMode: "AUTO" as const, manual: {} } : t)) } : f;
    }),
    onFillCell: (r, col) => {
      const above = form?.terms[r - 1], row = form?.terms[r];
      if (!above || !row) return;
      if (col === "termId") { if (above.termId) selectTerm(r, above.termId); return; } // choosing a charge also loads its defaults
      const aboveValue = above.calcType === "PERCENT" ? above.rate : above.inputAmount;
      const one: Partial<AssessmentTerm> | undefined = col === "calcType" ? { calcType: above.calcType }
        : col === "amount" ? (row.calcType === "PERCENT" ? { rate: aboveValue } : { inputAmount: aboveValue })
        : col === "override" ? { overrideAmount: above.overrideAmount } : col === "isOverridden" ? { isOverridden: above.isOverridden }
        : col === "allocationBasis" ? { allocationBasis: above.allocationBasis }
        : col === "againstLedgerId" ? { againstLedgerId: above.againstLedgerId, againstSubLedgerId: above.againstSubLedgerId }
        : col === "againstSubLedgerId" ? { againstSubLedgerId: above.againstSubLedgerId } : undefined;
      if (one) updateTerm(r, one);
    },
  });

  // ---- header: shown above the charges; it folds into a one-line summary once complete (Alt+Shift+H) ----
  const headerErrors = (f: Form) => {
    const e: Record<string, string> = {};
    if (!f.importBillId) e.importBillId = "Choose a posted goods bill";
    if (!f.assessmentDate) e.assessmentDate = "Assessment date is required";
    else if (f.assessmentDate.startsWith("?")) e.assessmentDate = "Enter a complete, valid date";
    return e;
  };
  const applyLive = (next: Form, scope: "header" | "terms") => {
    setForm(next);
    setErrors((previous) => {
      const out = { ...previous };
      if (scope === "header") {
        const h = headerErrors(next);
        for (const key of HEADER_KEYS) { if (h[key]) out[key] = h[key]; else delete out[key]; }
      } else {
        const active = next.terms.filter((t) => t.termId);
        const problem = active.find((t) => {
          const value = (t.calcType === "PERCENT" ? t.rate : t.inputAmount).trim();
          return (value !== "" && !/^\d+(\.\d+)?$/.test(value)) || (!t.againstLedgerId && value !== "" && Number(value) !== 0);
        });
        if (!active.length) out.terms = "Add at least one charge term";
        else if (problem && !/^\d+(\.\d+)?$/.test(chargeValue(problem))) out.terms = "Charge rate/amount must be a valid non-negative number";
        else if (problem && !problem.againstLedgerId) out.terms = "Each non-zero charge needs an against ledger (cash, bank, or party)";
        else delete out.terms;
      }
      return out;
    });
  };
  const editHeader = () => { shell.setHdrOff(false); focusLater('[data-field="assessmentDate"]', 40); };
  const jump = (field: string) => {
    if (field.startsWith("tab:")) { setWorkTab(field.slice(4) as WorkTab); return; }
    if (HEADER_KEYS.has(field)) shell.setHdrOff(false); else setWorkTab("charges");
    focusLater(`[data-field="${field}"]`, 80);
  };

  const save = async () => {
    if (!form || !editing) return;
    const e: Record<string, string> = headerErrors(form);
    if (!form.terms.some((t) => t.termId)) e.terms = "Add at least one charge term";
    for (const t of form.terms) {
      if (!t.termId) continue;
      const value = chargeValue(t);
      if (value !== "" && !/^\d+(\.\d+)?$/.test(value)) e.terms = "Charge rate/amount must be a valid non-negative number";
      else if (!t.againstLedgerId && value !== "" && Number(value) !== 0) e.terms = "Each non-zero charge needs an against ledger (cash, bank, or party)";
    }
    setErrors(e);
    if (Object.keys(e).length) {
      alertUser(Object.values(e)[0], "warn");
      if (Object.keys(e).some((k) => HEADER_KEYS.has(k))) { shell.setHdrOff(false); focusLater(`[data-field="${Object.keys(e).find((k) => HEADER_KEYS.has(k))}"]`, 80); }
      else {
        setWorkTab("charges");
        focusLater('[data-field^="terms."][aria-invalid="true"], [data-field^="terms."]', 80);
      }
      return;
    }
    setBusy(true);
    const body = {
      companyId: p.companyId, branchId: p.branchId, userId: p.userId, fiscalYear: p.fyCode,
      importBillId: Number(form.importBillId), assessmentDate: form.assessmentDate,
      referenceNo: form.referenceNo.trim() || null, remarks: form.remarks.trim() || null, terms: requestTerms(form), exemptLineIds: form.exemptLineIds,
    };
    try {
      const r = doc ? await importAssessmentApi.update(doc.id, p.companyId, body) : await importAssessmentApi.create(body);
      const d = r.document as Doc;
      setDoc(d); setForm(asForm(d)); setEditing(false); setPreview(d.preview ?? preview); baseSig.current = JSON.stringify(asForm(d));
      setMessage(`Saved draft ${d.assessmentNumber}`); p.onChanged();
    } catch (ex) {
      const err = ex as ApiError;
      if (err.field) {
        setErrors({ [err.field]: err.message });
        if (HEADER_KEYS.has(err.field)) shell.setHdrOff(false);
        focusLater(`[data-field="${err.field}"]`, 80);
      }
      alertUser(err.message, "err", "Could not save the assessment");
    }
    finally { setBusy(false); }
  };
  const beginEdit = () => { if (doc && !doc.isPosted && !doc.reversedAt) { setEditing(true); setMessage("Editing draft"); baseSig.current = JSON.stringify(form); } };
  const cancel = async () => {
    if (dirty && !(await dlg.confirm("Discard unsaved assessment changes?", { title: "Discard changes?", variant: "warning", confirmLabel: "Discard", cancelLabel: "Keep editing" }))) return;
    if (!doc) { p.onClose(p.tabId); return; }
    setForm(asForm(doc)); setEditing(false); setPreview(doc.preview ?? null);
    setErrors({}); setMessage("Changes discarded");
  };
  const applyAssessment = async () => {
    if (!doc || dirty) return;
    if (!(await dlg.confirm(`Apply assessment ${doc.assessmentNumber}? This freezes it, posts each charge to its own ledger against the chosen against ledger, and updates each product's landed cost.`, { title: "Apply assessment?", variant: "warning", confirmLabel: "Apply" }))) return;
    setBusy(true);
    try {
      const r = await importAssessmentApi.apply(doc.id, p.companyId, p.userId);
      const d = r.document as Doc;
      setDoc(d); setForm(asForm(d)); setPreview(d.preview ?? null);
      setMessage(`Applied assessment ${d.assessmentNumber}; landed valuation updated.`);
      p.onChanged();
    } catch (e) { alertUser((e as Error).message, "err", "Could not apply the assessment"); }
    finally { setBusy(false); }
  };
  const reverseAssessment = async () => {
    if (!doc || dirty) return;
    const reason = await dlg.prompt(`Reason for reversing assessment ${doc.assessmentNumber}:`, { title: "Reverse assessment", required: true, confirmLabel: "Reverse" });
    if (!reason) return;
    setBusy(true);
    try {
      const r = await importAssessmentApi.reverse(doc.id, p.companyId, p.userId, reason);
      const d = r.document as Doc;
      setDoc(d); setForm(asForm(d)); setPreview(d.preview ?? null);
      setMessage(`Reversed assessment ${d.assessmentNumber}; valuation recalculated.`);
      p.onChanged();
    } catch (e) { alertUser((e as Error).message, "err", "Could not reverse the assessment"); }
    finally { setBusy(false); }
  };
  const deleteDraft = async () => {
    if (!doc || doc.isPosted) return;
    if (!(await dlg.confirm(`Delete draft assessment ${doc.assessmentNumber}? This cannot be undone.`, { title: "Delete draft?", variant: "danger", confirmLabel: "Delete" }))) return;
    setBusy(true);
    try {
      await importAssessmentApi.remove(doc.id, p.companyId, p.userId);
      p.onChanged(); p.onClose(p.tabId);
    } catch (e) { alertUser((e as Error).message, "err", "Could not delete the draft"); setBusy(false); }
  };

  // ---- shortcuts: the same ones the screen always had, plus the panels ----
  const [helpOpen, setHelpOpen] = useState(false);
  const goSection = (dir: 1 | -1) => {
    const at = WORK_TABS.findIndex(([id]) => id === workTab);
    const next = WORK_TABS[(at + dir + WORK_TABS.length) % WORK_TABS.length][0];
    setWorkTab(next);
    focusLater(next === "charges" ? '[data-field^="terms."]' : next === "products" ? "[data-prow]" : "#apanel [data-scroll]", 60);
  };
  const focusZone = (zone: "sidebar" | "form") => {
    if (zone === "sidebar") { document.querySelector<HTMLElement>("[data-zone=sidebar] button[data-sb]")?.focus(); return; }
    document.querySelector<HTMLElement>("[data-zone=form] [data-field], [data-zone=form] [data-prow], [data-zone=form] button")?.focus();
  };
  const keys = useRef<() => (e: KeyboardEvent) => void>(() => () => {});
  keys.current = () => (e: KeyboardEvent) => {
    const target = e.target as HTMLElement;
    const typing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
    if (helpOpen) { if (e.key === "Escape" || e.key === "F1") { e.preventDefault(); e.stopPropagation(); setHelpOpen(false); } return; }
    if (e.key === "F1" || (e.key === "?" && !typing)) { e.preventDefault(); setHelpOpen(true); return; }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight") && !target.closest('[role="dialog"]')) {
      e.preventDefault(); goSection(e.key === "ArrowRight" ? 1 : -1); return;
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      if (e.shiftKey) return; // Alt+Shift+H / V / L / S / G belong to the shared entry shell
      if (e.code === "Digit1" || e.code === "Digit2") { e.preventDefault(); focusZone(e.code === "Digit1" ? "sidebar" : "form"); return; }
      if (e.code === "BracketLeft") { e.preventDefault(); toggleLeft(); }
      else if (e.code === "BracketRight") { e.preventDefault(); shell.setRightOff((v) => !v); }
      else if (e.code === "Backslash") { e.preventDefault(); const both = leftCollapsed && shell.rightOff; if (leftCollapsed === both) toggleLeft(); if (shell.rightOff === both) shell.setRightOff((v) => !v); }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && editing) { e.preventDefault(); void save(); }
    else if (e.key === "F3") { e.preventDefault(); p.onNew(); }
    else if (e.key === "F2" && doc && !editing) { e.preventDefault(); beginEdit(); }
    else if (e.key === "F6" && editing && !busy && !target.closest('[role="dialog"]')) { e.preventDefault(); addCharge(); }
    else if (e.key === "Escape" && editing && !target.closest('[role="dialog"]')) { e.preventDefault(); cancel(); }
  };
  useEffect(() => {
    const handler = (e: KeyboardEvent) => keys.current()(e);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const stateTone = (state: string): "green" | "amber" | "slate" | "blue" =>
    state === "APPLIED" ? "green" : state === "REVERSED" ? "amber" : "slate";
  const source = selectedImport ?? (doc ? { id: doc.importBillId, invoiceNumber: doc.invoiceNumber ?? `Goods bill ${doc.importBillId}`, invoiceDate: doc.importInvoiceDate ?? "" } : undefined);
  const isApplied = !!doc?.isPosted && !doc?.reversedAt;
  const lineRows = (preview?.lines ?? doc?.preview?.lines ?? []) as ImportAssessmentPreview["lines"];
  const resultFor = (t: AssessmentTerm) => preview?.termResults?.find?.((x: any) => x.termId === Number(t.termId) || x.termId === t.termId)
    ?? preview?.terms?.find?.((x: any) => x.termId === Number(t.termId));
  const activeTerms = form?.terms.filter((t) => t.termId) ?? [];
  const showStockColumn = activeTerms.some((t) => !t.capitalizable);
  const previewOk = !!preview && !previewError;
  const chargeLabel = (t: AssessmentTerm, i: number) => { const m: any = termById.get(t.termId); return m ? String(m.name || m.code) : `Charge ${i + 1}`; };
  const checks = useMemo(() => readiness({
    hasBill: !!form?.importBillId, hasDate: !!form?.assessmentDate && !form.assessmentDate.startsWith("?"), previewOk, previewPending,
    charges: (form?.terms ?? []).map((t, index) => ({
      index, hasTerm: !!t.termId, hasLedger: !!t.againstLedgerId, hasValue: chargeValue(t) !== "", label: chargeLabel(t, index),
      manualGap: t.capitalizable && t.allocationMode === "MANUAL" ? manualGapCents(cents((resultFor(t) as any)?.finalAmount ?? (resultFor(t) as any)?.amount ?? 0), t.manual) / 100 : 0,
    })),
  }), [form, preview, previewOk, previewPending]);
  // The charges as the tabs see them, what each adds to each product, the matrix and the postings: all read from the same preview Save and Apply use.
  const termViews = useMemo<LedgerCheckTerm[]>(() => (form?.terms ?? []).flatMap((t, i) => {
    if (!t.termId) return [];
    const m: any = termById.get(t.termId), r: any = resultFor(t);
    const saved = !editing ? doc?.terms?.find((x: any) => String(x.termId) === t.termId) : undefined;
    const amount = cents(r?.finalAmount ?? r?.amount ?? 0);
    const manual = t.capitalizable && t.allocationMode === "MANUAL";
    return [{
      formKey: t.key, termId: t.termId, code: String(m?.code ?? `Charge ${i + 1}`), name: String(m?.name ?? m?.code ?? `Charge ${i + 1}`),
      nature: (r?.nature ?? m?.nature ?? "ADDITIVE") as "ADDITIVE" | "DEDUCTIVE", capitalizable: t.capitalizable, basis: t.allocationBasis,
      mode: manual ? "MANUAL" as const : "AUTO" as const, amount, manual: manual ? t.manual : undefined, gap: manual ? manualGapCents(amount, t.manual) : 0,
      ownLedgerId: saved?.generalLedgerId ?? m?.generalLedgerId ?? null,
      againstLedgerId: t.againstLedgerId ? Number(t.againstLedgerId) : null, againstSubLedgerId: t.againstSubLedgerId ? Number(t.againstSubLedgerId) : null,
    }];
  }), [form, preview, doc, editing, termById]);
  const alloc = useMemo(() => allocationsByTerm(preview ?? doc?.preview ?? null, doc?.isPosted ? doc.allocations as any : undefined), [preview, doc]);
  const matrix = useMemo(() => buildMatrix(lineRows as PreviewLineLike[], termViews, alloc), [lineRows, termViews, alloc]);
  const ledgerTotals = useMemo(() => {
    const src: any = preview ?? doc?.preview;
    if (!src) return null;
    const sumOf = (pick: (l: PreviewLineLike) => unknown) => (lineRows as PreviewLineLike[]).reduce((a, l) => a + cents(pick(l)), 0);
    return {
      goods: cents(src.goodsValue), services: cents(src.invoicedCapitalizedCosts), earlier: cents(src.existingPurchaseTermCosts), assessed: cents(src.capitalizedAssessments), landed: cents(src.totalLandedValue),
      lineLanded: sumOf((l) => l.landedValue), lineAssessed: sumOf((l) => l.capitalizedAssessments),
    };
  }, [preview, doc, lineRows]);
  const ledgerResult = useMemo(() => ledgerCheck(termViews, lookups.vendors, alloc, ledgerTotals), [termViews, lookups.vendors, alloc, ledgerTotals]);
  // Apply waits for the readiness checks and for every ledger check; a passing ledger check adds nothing to the side panel.
  const allChecks = useMemo(() => [...checks.map((c) => (c.id === "splits" ? { ...c, focus: "tab:products" } : c)), ...ledgerResult.checks.filter((c) => !c.ok)], [checks, ledgerResult]);
  const firstProblem = allChecks.find((c) => !c.ok);
  const gapCount = termViews.filter((t) => t.capitalizable && (t.gap ?? 0) !== 0).length;
  const ledgerFails = ledgerResult.checks.some((c) => !c.ok);
  const readyToShow = previewOk && !previewPending;
  const editProductAmount = (termId: string, line: number, value: string) => setForm((f) => !f ? f : ({
    ...f,
    terms: f.terms.map((t) => {
      if (t.termId !== termId) return t;
      // the first typed amount turns the charge to a manual split; every other product keeps the amount automatic gave it
      const base = t.allocationMode === "MANUAL" ? t.manual : manualSeed(termId, alloc, (lineRows as PreviewLineLike[]).map(lineId));
      return { ...t, allocationMode: "MANUAL" as const, manual: { ...base, [String(line)]: value } };
    }),
  }));
  const resetToAuto = (termId: string) => setForm((f) => !f ? f : ({ ...f, terms: f.terms.map((t) => (t.termId === termId ? { ...t, allocationMode: "AUTO" as const, manual: {} } : t)) }));
  const tabKeys = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const at = WORK_TABS.findIndex(([id]) => id === workTab);
    const next = WORK_TABS[(at + (e.key === "ArrowRight" ? 1 : -1) + WORK_TABS.length) % WORK_TABS.length][0];
    setWorkTab(next);
    focusLater(`#atab-${next}`, 0);
  };
  const canApply = !!doc && !doc.isPosted && !doc.reversedAt && !editing && !dirty;
  const insightCharges = (form?.terms ?? []).flatMap((t, i) => {
    if (!t.termId) return [];
    const r: any = resultFor(t);
    const amount = Number(r?.finalAmount ?? r?.amount ?? 0);
    return [{ key: t.key, label: chargeLabel(t, i), amount: Number.isFinite(amount) ? amount : 0, inStock: t.capitalizable }];
  });
  const duplicates = openAssessmentsFor(p.assessments as { id: number; importBillId?: number | null; state?: string; assessmentNumber: string }[], form?.importBillId ? Number(form.importBillId) : null, doc?.id)
    .map((r) => ({ id: r.id, assessmentNumber: r.assessmentNumber, state: String(r.state ?? "") }));
  const downloadCsv = () => {
    if (!lineRows.length) return;
    const blob = new Blob(["﻿" + allocationCsv(lineRows as any, isImport)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `${doc?.assessmentNumber ?? "cost-assessment"}-landed-cost.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMessage(`Downloaded the landed cost of ${lineRows.length} product line${lineRows.length === 1 ? "" : "s"}.`);
  };

  if (!form) {
    return <section data-assessment-document className="grid min-h-0 flex-1 place-items-center text-slate-500">{message === "Loading…" ? "Loading…" : message}</section>;
  }
  const billLabel = source ? `${source.invoiceNumber}${source.invoiceDate ? ` · ${source.invoiceDate}` : ""}` : "";
  const stats = ([
    ["Goods value", preview?.goodsValue], [isImport ? "CIF base" : "Base value", preview?.cifValue], ["Invoiced services", preview?.invoicedCapitalizedCosts],
    ["Earlier costs", preview?.existingPurchaseTermCosts], ["Assessed net", preview?.assessedNet], ["Final landed value", preview?.totalLandedValue],
  ] as const);

  const sourceVendorId = String(selectedImport?.vendorGLId ?? doc?.importVendorGLId ?? "");
  const sourceSubLedgerId = String(selectedImport?.subLedgerId ?? doc?.importSubLedgerId ?? "");
  const vendor = lookups.vendors.find((v) => String(v.id) === sourceVendorId);
  const headerDone = Object.keys(headerErrors(form)).length === 0;
  const ro = !editing || busy;
  const fmtDate = (v: string) => (v ? (p.calendar === "BS" ? adToBs(v) ?? v : v) : "—");

  return (
    <>
      <EntryFrame shell={shell} partyLabel="Vendor" partyName={vendor?.name}
        onFormKeyDown={(e) => shell.formKeyDown(e, { headerDone, ro })}
        summary={<HeaderSummary shell={shell} onOpen={editHeader} trailing={doc ? <Pill text={doc.state} tone={stateTone(doc.state)} /> : undefined}
          items={[vendor?.name ?? "Goods bill", billLabel || "—", doc ? `Assessment ${doc.assessmentNumber}` : "New assessment", fmtDate(form.assessmentDate), ...(form.referenceNo ? [form.referenceNo] : [])]} />}
        header={<WideHeader>
          <HField label="Assessment No" span={2}>
            <input className={`${fieldClass} bg-slate-100`} readOnly aria-readonly="true" tabIndex={-1} value={doc ? String(doc.assessmentNumber) : "New"} />
          </HField>
          <HField label="Assessment Date" span={2} required error={errors.assessmentDate}>
            <DateInput fieldName="assessmentDate" value={form.assessmentDate} calendar={p.calendar} hasError={!!errors.assessmentDate} disabled={!editing || busy}
              onChange={(v) => form && applyLive({ ...form, assessmentDate: v }, "header")} onBlurField={() => {}} />
          </HField>
          <HField label="Posted goods bill (local or import)" span={4} required error={errors.importBillId}>
            <MasterReferencePicker
              fieldName="importBillId" required label="Posted goods bill (local or import)" value={form.importBillId} options={importOptions}
              onChange={(v) => {
                if (v === form.importBillId) return;
                const hadManualAmounts = form.terms.some((term) => Object.values(term.manual).some((amount) => amount.trim() !== ""));
                applyLive({ ...form, importBillId: v, terms: form.terms.map((term) => ({ ...term, manual: {} })), exemptLineIds: [] }, "header");
                if (hadManualAmounts) setMessage("Source bill changed; previous product allocations were cleared.");
              }} disabled={!editing || busy || !!doc} hasError={!!errors.importBillId}
              scopeKey="purchase-bills" contextKey={`${p.companyId}:${p.branchId}`} placeholder="Choose a goods bill…" onCommit={(el, dir) => focusStep(el, dir)}
            />
          </HField>
          <HField label={isImport ? "Customs / reference no" : "Reference no"} span={2}>
            <input data-assessment-field data-field="referenceNo" className={fieldClass} maxLength={60} disabled={!editing || busy} value={form.referenceNo} onChange={(e) => applyLive({ ...form, referenceNo: e.target.value }, "header")} />
          </HField>
        </WideHeader>}
        lines={<div className="flex min-h-0 flex-1 flex-col"
          onFocusCapture={(e) => { const row = (e.target as HTMLElement).closest<HTMLElement>("[data-prow]"); if (row?.dataset.pcode) setFocusedProductCode(row.dataset.pcode); }}>
                <div className="flex shrink-0 items-end justify-between gap-2 border-b border-slate-200">
                <div role="tablist" aria-label="Assessment sections" className="flex gap-0.5">
                  {WORK_TABS.map(([id, label]) => {
                    const on = workTab === id;
                    const flag = (id === "products" && gapCount > 0) || (id === "ledger" && ledgerFails);
                    return (
                      <button key={id} type="button" role="tab" id={`atab-${id}`} aria-selected={on} aria-controls="apanel" tabIndex={on ? 0 : -1} data-nav={`tab-${id}`}
                        onClick={() => setWorkTab(id)} onKeyDown={tabKeys}
                        className={`relative -mb-px flex h-8 items-center gap-1 border-b-2 px-2.5 text-[12px] transition-colors ${on ? "border-cobalt-700 font-semibold text-ink" : "border-transparent text-slate-600 hover:text-ink"}`}>
                        {label}
                        {id === "charges" && activeTerms.length > 0 && <span className="lg-count">{activeTerms.length}</span>}
                        {flag && <span className="h-2 w-2 rounded-full bg-red-600" role="img" aria-label="needs attention" />}
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center gap-1">
                  <button type="button" data-nav="split-by" className={`btn mb-0.5 h-7 px-2 text-[11px] ${splitOpen ? "bg-cobalt-50 text-cobalt-800" : ""}`} onClick={() => setSplitOpen((v) => !v)} aria-expanded={splitOpen}><span aria-hidden>↕</span> Split by</button>
                  <button type="button" data-nav="download-csv" className="btn mb-0.5 h-7 px-2 text-[11px]" disabled={!lineRows.length} onClick={downloadCsv} title="Download the landed cost of every product line as a spreadsheet file"><Download size={12} /> CSV</button>
                  <button type="button" data-nav="add-charge" className="btn btn-primary mb-0.5 h-7 px-2 text-[11px]" disabled={!editing || busy} onClick={addCharge}><Plus size={12} /> Add</button>
                </div>
              </div>

              <section id="apanel" role="tabpanel" aria-labelledby={`atab-${workTab}`} className="lg-card flex min-h-0 flex-1 flex-col">
                {workTab === "charges" ? (
                  <>
                    {splitOpen && <div role="group" aria-label="How charges are split over products" className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-slate-100 px-3 py-1.5 text-[11.5px]">
                      <span className="font-semibold text-slate-600">Split over products</span>
                      <label className="inline-flex items-center gap-1.5">
                        <input type="radio" name={`split-mode-${p.tabId}`} data-field="splitMode.same" checked={form.splitMode === "SAME"} disabled={!editing || busy} onChange={() => setSplitMode("SAME")} /> Same for all charges
                      </label>
                      {form.splitMode === "SAME" && (
                        <select data-field="sameBasis" className={`${fieldClass} h-7 w-[130px]`} aria-label="Split used for every charge" disabled={!editing || busy} value={form.sameBasis} onChange={(e) => setSameBasis(e.target.value as Basis)}>
                          <option value="VALUE">Product value</option>
                          <option value="QUANTITY">Quantity</option>
                        </select>
                      )}
                      <label className="inline-flex items-center gap-1.5">
                        <input type="radio" name={`split-mode-${p.tabId}`} data-field="splitMode.different" checked={form.splitMode === "DIFFERENT"} disabled={!editing || busy} onChange={() => setSplitMode("DIFFERENT")} /> Different for each charge
                      </label>
                      <span className="text-[11.5px] text-slate-500">Product amounts are worked out automatically; check or change them on the Product-wise tab.</span>
                    </div>}
                    <div className="flex min-h-0 flex-1 flex-col">
                <div data-grid="charges" {...chargeRows.gridProps}
                  onFocusCapture={(e) => {
                    const field = (e.target as HTMLElement).getAttribute("data-field") ?? "";
                    const match = /^terms\.(\d+)\./.exec(field);
                    if (match) setFocusedChargeRow(Number(match[1]));
                  }}
                  onKeyDown={chargeRows.handleKey} aria-label="Charges; Delete removes the selected row, Ctrl+D copies the row above"
                  className="lg-scroll lg-grid min-h-0 flex-1 overflow-auto overscroll-contain outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cobalt-600 [&_.fld]:h-7 [&_select]:h-7">
                  <table className="xl-table min-w-[700px] table-fixed text-[11.5px]">
                    <colgroup>
                      <col style={{ width: chargeWidths.row }} /><col style={{ width: chargeWidths.term }} /><col style={{ width: chargeWidths.calc }} /><col style={{ width: chargeWidths.amount }} />
                      {form.splitMode === "DIFFERENT" && <col style={{ width: chargeWidths.split }} />}
                      <col style={{ width: chargeWidths.own }} /><col style={{ width: chargeWidths.against }} /><col style={{ width: chargeWidths.sign }} />{showStockColumn && <col style={{ width: chargeWidths.stock }} />}{isImport && <col style={{ width: chargeWidths.vat }} />}<col style={{ width: chargeWidths.calculated }} /><col style={{ width: chargeWidths.remove }} />
                    </colgroup>
                    <thead className="lg-th">
                      <tr>
                        <th className="xl-rowhead relative px-0 py-1 text-center">#<span role="separator" aria-label="Resize row number column" className="absolute inset-y-0 right-0 w-2 cursor-col-resize" onPointerDown={(e) => startChargeColumnResize("row", e)} /></th>
                        <th className="relative px-1 py-1 text-center">Charge term<span role="separator" aria-label="Resize charge term column" className="absolute inset-y-0 right-0 w-2 cursor-col-resize" onPointerDown={(e) => startChargeColumnResize("term", e)} /></th>
                        <th className="relative px-1 py-1 text-center">Calculation<span role="separator" aria-label="Resize calculation column" className="absolute inset-y-0 right-0 w-2 cursor-col-resize" onPointerDown={(e) => startChargeColumnResize("calc", e)} /></th>
                        <th className="relative px-1 py-1 text-center">Rate / amount<span role="separator" aria-label="Resize rate or amount column" className="absolute inset-y-0 right-0 w-2 cursor-col-resize" onPointerDown={(e) => startChargeColumnResize("amount", e)} /></th>
                        {form.splitMode === "DIFFERENT" && <th className="relative px-1 py-1 text-center">Split by<span role="separator" aria-label="Resize split by column" className="absolute inset-y-0 right-0 w-2 cursor-col-resize" onPointerDown={(e) => startChargeColumnResize("split", e)} /></th>}
                        <th className="relative px-1 py-1 text-center">Own ledger<span role="separator" aria-label="Resize own ledger column" className="absolute inset-y-0 right-0 w-2 cursor-col-resize" onPointerDown={(e) => startChargeColumnResize("own", e)} /></th>
                        <th className="relative px-1 py-1 text-center">Against ledger<span role="separator" aria-label="Resize against ledger column" className="absolute inset-y-0 right-0 w-2 cursor-col-resize" onPointerDown={(e) => startChargeColumnResize("against", e)} /></th>
                        <th className="relative px-1 py-1 text-center">Sign<span role="separator" aria-label="Resize sign column" className="absolute inset-y-0 right-0 w-2 cursor-col-resize" onPointerDown={(e) => startChargeColumnResize("sign", e)} /></th>
                        {showStockColumn && <th className="relative px-1 py-1 text-center" title="Affects costing when enabled on the term">Stock value<span role="separator" aria-label="Resize stock value column" className="absolute inset-y-0 right-0 w-2 cursor-col-resize" onPointerDown={(e) => startChargeColumnResize("stock", e)} /></th>}
                        {isImport && <th className="relative px-1 py-1 text-center" title="Tick when customs charged VAT on this charge">In VAT<span role="separator" aria-label="Resize in VAT column" className="absolute inset-y-0 right-0 w-2 cursor-col-resize" onPointerDown={(e) => startChargeColumnResize("vat", e)} /></th>}
                        <th className="relative px-1 py-1 text-center">Calculated<span role="separator" aria-label="Resize calculated column" className="absolute inset-y-0 right-0 w-2 cursor-col-resize" onPointerDown={(e) => startChargeColumnResize("calculated", e)} /></th>
                        <th className="relative p-1" aria-label="Remove"><span role="separator" aria-label="Resize remove column" className="absolute inset-y-0 right-0 w-2 cursor-col-resize" onPointerDown={(e) => startChargeColumnResize("remove", e)} /></th>
                      </tr>
                    </thead>
                    <tbody>
                      {form.terms.map((t, i) => {
                        const m: any = termById.get(t.termId);
                        const fixed = m?.isEditable === false; // the master fixes this charge's type and value
                        const result = preview?.termResults?.find?.((x: any) => x.termId === Number(t.termId) || x.termId === t.termId)
                          ?? preview?.terms?.find?.((x: any) => x.termId === Number(t.termId));
                        const subs = (lookups?.subLedgers ?? []).filter((x) => String(x.generalLedgerId) === t.againstLedgerId);
                        const baseValue = t.calcType === "PERCENT" ? t.rate : t.inputAmount;
                        const displayValue = t.isOverridden ? t.overrideAmount : baseValue;
                        const nature = result?.nature ?? m?.nature;
                        const ownLedger = m ? ((lookups?.vendors ?? []).find((l) => String(l.id) === String(m.generalLedgerId))?.name ?? "—") : "—";
                        return (
                          <Fragment key={t.key}>
                            <tr data-row={i} data-selected={chargeRows.rowSel === i} style={{ height: chargeRowHeight }} className="align-top transition-colors hover:bg-cobalt-50/40">
                              <td className="xl-rowhead p-0"><button type="button" className="h-full min-h-[32px] w-full tabular-nums" {...chargeRows.rowHeadProps(i)}>{i + 1}</button></td>
                              <td className="px-1 py-1">
                                <MasterReferencePicker fieldName={`terms.${i}.termId`} label={`Charge ${i + 1}`} required value={t.termId} options={termOptions}
                                  onChange={(v) => selectTerm(i, v)} onCommit={chargeRows.afterCombo} disabled={!editing || busy} scopeKey="purchase-terms"
                                  contextKey={`${p.companyId}:${p.branchId}`} placeholder="Choose charge…" hasError={!!errors.terms && !t.termId} />
                              </td>
                              <td className="px-1 py-1">
                                <select data-field={`terms.${i}.calcType`} className={fieldClass} disabled={!editing || busy || !t.termId || fixed} aria-label={`Calculation type for charge ${i + 1}`}
                                  value={t.calcType} onChange={(e) => updateTerm(i, { calcType: e.target.value as AssessmentTerm["calcType"] })}>
                                  <option value="PERCENT">Percent</option>
                                  <option value="AMOUNT">Fixed amount</option>
                                </select>
                              </td>
                              <td className="px-1 py-1">
                                <div className="flex gap-1.5">
                                  <input data-field={`terms.${i}.amount`} aria-label={t.calcType === "PERCENT" ? `Rate for charge ${i + 1}` : `Amount for charge ${i + 1}`}
                                    className={`${fieldClass} text-right tabular-nums`} disabled={!editing || busy || !t.termId || fixed}
                                    value={displayValue} inputMode="decimal"
                                    onFocus={(e) => e.currentTarget.select()}
                                    onChange={(e) => updateTerm(i, { isOverridden: true, overrideAmount: e.target.value })}
                                    placeholder={t.calcType === "PERCENT" ? "Percent" : "Amount"} />
                                </div>
                              </td>
                              {form.splitMode === "DIFFERENT" && (
                                <td className="px-1 py-1">
                                  <select data-field={`terms.${i}.allocationBasis`} className={fieldClass} disabled={!editing || busy || !t.capitalizable || !t.termId} aria-label={`Split for charge ${i + 1}`}
                                    value={t.allocationBasis} onChange={(e) => updateTerm(i, { allocationBasis: e.target.value as Basis })}>
                                    <option value="VALUE">Product value</option>
                                    <option value="QUANTITY">Quantity</option>
                                  </select>
                                </td>
                              )}
                              <td className="relative px-1 py-1 text-left text-[11px] text-slate-600"><span className="block truncate" title={ownLedger}>{ownLedger}</span></td>
                              <td className="px-1 py-1">
                                <MasterReferencePicker fieldName={`terms.${i}.againstLedgerId`} label={`Against ledger for charge ${i + 1}`} required value={t.againstLedgerId}
                                  options={againstOptions(m?.generalLedgerId)} onChange={(v) => updateTerm(i, { againstLedgerId: v, againstSubLedgerId: "" })} onCommit={chargeRows.afterCombo}
                                  disabled={!editing || busy || !t.termId} scopeKey="vendor-ledgers" contextKey={`${p.companyId}:${p.branchId}`} createMaster={VENDOR_PARTY} showNoLedgerOption
                                  placeholder="Choose ledger…" hasError={!!errors.terms && !!t.termId && !t.againstLedgerId} />
                                {subs.length > 0 && (
                                  <div className="mt-1">
                                    <MasterReferencePicker fieldName={`terms.${i}.againstSubLedgerId`} label={`Sub-ledger for charge ${i + 1}`} value={t.againstSubLedgerId}
                                      options={subOptions(t.againstLedgerId)} onChange={(v) => updateTerm(i, { againstSubLedgerId: v })} onCommit={chargeRows.afterCombo}
                                      disabled={!editing || busy} scopeKey="sub-ledger" contextKey={`${p.companyId}:${p.branchId}:${t.againstLedgerId}`}
                                      createMaster={{ key: "sub-ledger", defaults: { generalLedgerId: t.againstLedgerId } }} placeholder="Choose sub ledger…"
                                      required={!!(lookups.vendors ?? []).find((l) => String(l.id) === t.againstLedgerId)?.requiresSubLedger} />
                                  </div>
                                )}
                              </td>
                              <td className="px-1 py-1 text-center">
                                <span className={`font-semibold ${nature === "DEDUCTIVE" ? "text-rose-700" : "text-emerald-700"}`} aria-label={nature === "DEDUCTIVE" ? "Negative" : "Positive"}>{nature === "DEDUCTIVE" ? "−" : "+"}</span>
                              </td>
                              {showStockColumn && <td className="px-1 py-1 text-center">
                                <span title="Affects costing when enabled on the term" className={`inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold ${!t.termId ? "text-slate-300" : t.capitalizable ? "bg-green-100 text-green-800" : "bg-slate-100 text-slate-600"}`}>
                                  {!t.termId ? "—" : t.capitalizable ? "Stock" : "Not stock"}
                                </span>
                              </td>}
                              {isImport && <td className="px-1 py-1 text-center">
                                {!t.termId || isVatTerm(m)
                                  ? <span className="text-slate-300">—</span>
                                  : <input type="checkbox" data-field={`terms.${i}.inVatBase`} className="mt-1.5 h-4 w-4 accent-cobalt-700" checked={t.inVatBase} disabled={!editing || busy}
                                      aria-label={`Customs charged VAT on charge ${i + 1}`} onChange={(e) => updateTerm(i, { inVatBase: e.target.checked })} />}
                              </td>}
                              <td className="px-1 py-1">
                                <input data-field={`terms.${i}.calculated`} aria-label={`Calculated amount for charge ${i + 1}`} inputMode="decimal"
                                  className={`${fieldClass} text-right font-medium tabular-nums`} disabled={!editing || busy || !t.termId || fixed}
                                  value={result ? String(result.finalAmount ?? result.amount ?? "") : ""}
                                  placeholder="—" onFocus={(e) => e.currentTarget.select()}
                                  onChange={(e) => updateTerm(i, { isOverridden: true, overrideAmount: e.target.value })} />
                              </td>
                              <td className="p-1 pt-2 text-right">
                                <button type="button" className="btn h-7 w-7 justify-center px-0 text-slate-500 hover:text-rose-700" disabled={!editing || busy || form.terms.length === 1}
                                  title="Remove charge (Delete when the row is selected)" aria-label={`Remove charge ${i + 1}`} onClick={() => applyLive({ ...form, terms: form.terms.filter((_, n) => n !== i) }, "terms")}>
                                  <Trash2 size={13} />
                                </button>
                                <span role="separator" aria-label={`Resize row ${i + 1} height`} className="absolute bottom-0 right-0 h-2 w-8 cursor-row-resize" onPointerDown={startChargeRowResize} />
                              </td>
                            </tr>
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                      {errors.terms && <p className="shrink-0 px-4 pb-2 text-[12px] text-rose-700" role="alert">{errors.terms}</p>}
                    </div>
                  </>
                ) : !form.importBillId ? (
                  <div className="m-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-[12px] text-slate-600">
                    Select a posted goods bill to unlock product allocation and landed-cost impact. <button type="button" className="ml-1 font-semibold text-cobalt-700 underline underline-offset-2" onClick={editHeader}>Choose a goods bill</button>.
                  </div>
                ) : workTab === "products" ? (
                  <ProductsTab lines={lineRows as PreviewLineLike[]} terms={termViews} alloc={alloc} editing={editing} ready={readyToShow} hasLinked={matrix.hasLinked}
                    splitSummary={form.splitMode === "SAME" ? `${form.sameBasis === "QUANTITY" ? "quantity" : "product value"} for every charge` : "set per charge"}
                    onChangeSplit={() => setWorkTab("charges")} onEditAmount={editProductAmount} onResetAuto={resetToAuto}
                    exemptLineIds={isImport ? form.exemptLineIds : undefined} onToggleExempt={(id) => !busy && applyLive({ ...form, exemptLineIds: form.exemptLineIds.includes(id) ? form.exemptLineIds.filter((x) => x !== id) : [...form.exemptLineIds, id].sort((a, b) => a - b) }, "terms")} />
                ) : workTab === "matrix" ? (
                  <MatrixTab matrix={matrix} ready={readyToShow} />
                ) : (
                  <LedgerTab result={ledgerResult} ready={readyToShow} voucherNumber={doc?.voucherNumber} reversalVoucherNumber={doc?.reversalVoucherNumber} />
                )}
                {isImport && preview?.vat && <VatStrip vat={preview.vat} />}
              </section>
        </div>}
        below={<div className="shrink-0 px-3 pb-2">
          <label className="block lg-label [&>textarea]:mt-1">Remarks
            <NarrationInput multiline companyId={p.companyId} id="assessment-remarks" data-assessment-field data-field="remarks" className="fld min-h-[34px] w-full resize-y py-1" rows={1} maxLength={1024}
              disabled={!editing || busy} value={form.remarks} onText={(v) => applyLive({ ...form, remarks: v }, "header")} placeholder="Add a note for this assessment" />
          </label>
        </div>}
        partyPanel={<div className="space-y-2 px-2 py-1.5 text-[12px]">
          <div className="space-y-0.5">
            {vendor ? <>
              <div className="truncate font-semibold text-ink" title={vendor.name}>{vendor.name}</div>
              {vendor.paymentTermDays != null && <div className="flex justify-between text-slate-600"><span>Payment terms</span><span>{vendor.paymentTermDays} days</span></div>}
              {vendor.creditLimit && <div className="flex justify-between text-slate-600"><span>Credit limit</span><span className="tabular-nums">{money(vendor.creditLimit)}</span></div>}
            </> : <p className="text-slate-500">Choose a goods bill to see its vendor.</p>}
          </div>
          <div className="border-t border-slate-200 pt-1.5">
            <div className="mb-1 text-[11px] font-semibold text-slate-600">Landed cost</div>
            {form.importBillId
              ? <AssessmentInsights preview={preview ?? doc?.preview ?? null} previewError={previewError} previewPending={previewPending}
                  source={selectedImport ? { label: billLabel, cif: String(selectedImport.cifValue ?? "0"), isImport, lineCount: selectedImport.lines?.length ?? 0 } : undefined}
                  charges={insightCharges} duplicates={duplicates} checks={allChecks} showChecks={!isApplied && !doc?.reversedAt} onJump={jump} />
              : <EmptyPanel>What the charges do to the landed cost appears here once a goods bill is chosen.</EmptyPanel>}
          </div>
        </div>}
        stockPanel={<ProductInfoPanel lookups={lookups} productId={focusedProductId} info={productInfo} calendar={p.calendar} currentRate="" />}
        ledger={<VendorLedgerPeek companyId={p.companyId} branchId={p.branchId} branchName={p.branchName} fiscalYear={lookups.fiscalYears.find((y) => y.startDate <= form.assessmentDate && form.assessmentDate <= y.endDate)?.code ?? p.fyCode}
          date={form.assessmentDate} vendorGLId={sourceVendorId} subLedgerId={sourceSubLedgerId} calendar={p.calendar} />}
        footerMain={!!form.importBillId ? (
          <section aria-label="Cost assessment summary" aria-live="polite" aria-busy={previewPending} className="flex min-w-0 flex-1 flex-wrap items-end gap-x-6 gap-y-2">
            {stats.slice(0, -1).map(([label, value]) => (
              <div key={label} className="min-w-0">
                <div className="text-[12px] text-white/60">{label}</div>
                <div className="text-[15px] font-semibold tabular-nums">{value == null ? "—" : safeMoney(value)}</div>
              </div>
            ))}
            <span className="tape-sep mb-1 self-end" aria-hidden />
            <div className="min-w-0">
              <div className="text-[12px] text-white/60">Final landed value</div>
              <div key={String(stats[stats.length - 1][1])} className="lg-settle truncate text-[26px] font-semibold leading-tight tabular-nums text-brass">{stats[stats.length - 1][1] == null ? "—" : safeMoney(stats[stats.length - 1][1])}</div>
            </div>
            {previewError && <span role="alert" className="max-w-[40ch] truncate text-[12px] text-rose-300" title={previewError}>{previewError}</span>}
          </section>
        ) : <CountStrip items={[["Charges", activeTerms.length], ["Status", doc?.state ?? "Draft"]]} />}
        footerButtons={<>
          {editing ? (
            <>
              <button type="button" className="btn btn-primary" data-nav data-save-button disabled={busy} onClick={() => void save()}><Save size={14} /> Save draft <span className="kbd">Ctrl+S</span></button>
              <button type="button" data-nav className="btn" disabled={busy} onClick={cancel}><X size={14} /> Cancel <span className="kbd">Esc</span></button>
            </>
          ) : (
            <>
              <button type="button" className="btn btn-primary" onClick={() => p.onNew()}><Plus size={14} /> New assessment <span className="kbd">F3</span></button>
              <button type="button" className="btn" disabled={!doc || busy} onClick={startCopy}><Copy size={14} /> Copy</button>
              <button type="button" className="btn" disabled={!doc || doc.isPosted || !!doc.reversedAt} onClick={beginEdit}><Pencil size={14} /> Edit draft <span className="kbd">F2</span></button>
              <button type="button" className="btn" disabled={!doc || doc.isPosted || !!doc.reversedAt} onClick={() => void deleteDraft()}><Trash2 size={14} /> Delete draft</button>
              {canApply && <button type="button" className="btn btn-primary" disabled={busy || !!firstProblem} title={firstProblem ? `Not ready: ${firstProblem.label}` : undefined} onClick={() => void applyAssessment()}><FileCheck2 size={14} /> Apply assessment</button>}
              {isApplied && <button type="button" className="btn" disabled={busy} onClick={() => void reverseAssessment()}><RotateCcw size={14} /> Reverse</button>}
            </>
          )}
          {doc?.reversedAt && <span className="text-[12px] text-amber-300">Reversed: {doc.reversalReason}</span>}
        </>} />
      {helpOpen && <ShortcutsOverlay onClose={() => setHelpOpen(false)} shortcuts={ASSESSMENT_HELP} />}
    </>
  );
}
