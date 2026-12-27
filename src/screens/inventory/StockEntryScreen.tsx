import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCheck, ClipboardList, RotateCcw } from "lucide-react";
import { FooterIconButton } from "../../components/FooterIconButton";
import { bomApi, stockEntryApi, type BomRow, type OpenIssue, type ReceiptIssue, type CostBill, type CountSheetRow, type PDoc, type PLookups, type StockEntryType } from "../../api";
import type { EntryTabProps } from "../../components/purchase/DocWorkspace";
import { COMMON_HELP, HINTS } from "../../components/purchase/Bits";
import { DateCell, RemarksTable, SelectInput, TextInput } from "../../components/purchase/BillTables";
import { CountStrip, EMPTY_LOOKUPS, EntryButtons, EntryFrame, HField, HeaderSummary, WideHeader, useEntryShell } from "../../components/purchase/EntryShell";
import { ProductInfoPanel, useProductInfo } from "../../components/purchase/ProductInfo";
import { Dialog, useDialog } from "../../components/Dialog";
import { ShortcutsOverlay } from "../../components/ShortcutsOverlay";
import { DateInput } from "../../components/DateInput";
import { adToBs } from "../../lib/nepaliDate";
import { LinesGrid, type ColKey } from "../../components/purchase/LinesGrid";
import { useEntryControl } from "../../lib/useEntryControl";
import { NumberField } from "../../components/purchase/NumberField";
import { blankLine, dateErr, defaultDate, effectiveQty, isBlankLine, lineFromDoc, lineToPayload, str, validateLines, type LineRow } from "../../lib/purchaseForm";
import { useDocScreen, type DocApi, type DocConfig, type Errors } from "../purchase/useDocScreen";
import { FactoryCosts, blankCost, costError, isBlankCost, type CostRow } from "./FactoryCosts";
import { toPLookups, type SalesScreenProps } from "../sales/SalesInvoiceScreen";

// Stock Transfer, Stock Adjustment, Physical Stock and the rest: one screen on the shared entry layout, switched by `type`. Nothing is posted to the ledger;
// confirming moves the stock, reversing writes the opposite movements.
export interface StockForm {
  numberSeriesId: string; docNumber: string; entryDate: string; locationId: string; toLocationId: string; direction: string; reason: string; issuedTo: string; issueEntryId: string; remarks: string; bomId: string; bomQty: string; lines: LineRow[]; costs: CostRow[];
}
export const STOCK_ENTRY_OPTIONS = [{ value: "DRAFT", label: "Draft" }, { value: "CONFIRMED", label: "Confirmed" }, { value: "REVERSED", label: "Reversed" }];
export const REASONS: [string, string][] = [
  ["PHYSICAL_COUNT", "Physical count"], ["DAMAGED", "Damaged"], ["EXPIRED", "Expired"], ["WASTAGE", "Wastage"], ["LOST_OR_STOLEN", "Lost or stolen"], ["FOUND", "Found"], ["OTHER", "Other"],
];
export const reasonLabel = (v: string | null | undefined) => REASONS.find(([k]) => k === v)?.[1] ?? "";
export const TYPE_TEXT: Record<StockEntryType, { title: string; singular: string; docType: "STOCK_TRANSFER" | "STOCK_ADJUSTMENT" | "STOCK_ISSUE" | "STOCK_CONSUMPTION" | "STOCK_ISSUE_RETURN" | "STOCK_FINISHED_GOODS" | "STOCK_PHYSICAL"; storage: string; takenBy: string; takenByHint: string }> = {
  TRANSFER: { title: "Stock Transfer", singular: "transfer", docType: "STOCK_TRANSFER", storage: "stock-transfer", takenBy: "", takenByHint: "" },
  ADJUSTMENT: { title: "Stock Adjustment", singular: "adjustment", docType: "STOCK_ADJUSTMENT", storage: "stock-adjustment", takenBy: "", takenByHint: "" },
  ISSUE: { title: "Stock Issue", singular: "issue", docType: "STOCK_ISSUE", storage: "stock-issue", takenBy: "Issued to", takenByHint: "Person, department or job" },
  CONSUMPTION: { title: "Stock Consumption", singular: "consumption", docType: "STOCK_CONSUMPTION", storage: "stock-consumption", takenBy: "Used for", takenByHint: "Department, job or purpose (optional)" },
  ISSUE_RETURN: { title: "Stock Issue Return", singular: "issue return", docType: "STOCK_ISSUE_RETURN", storage: "stock-issue-return", takenBy: "Returned by", takenByHint: "Person or department (optional)" },
  FINISHED_GOODS: { title: "Finished Goods Receipt", singular: "finished goods receipt", docType: "STOCK_FINISHED_GOODS", storage: "stock-finished-goods", takenBy: "", takenByHint: "" },
  PHYSICAL: { title: "Physical Stock", singular: "physical count", docType: "STOCK_PHYSICAL", storage: "stock-physical", takenBy: "", takenByHint: "" },
};
const HELP: [string, string][] = [
  ...COMMON_HELP.filter(([k]) => k !== "Alt+4"),
  ["Confirm (button)", "The stock moves now. A confirmed entry is final; correct it by reversing."],
  ["Reverse (button)", "Writes the opposite stock movements, with a reason and a date in an open period. The entry stays on record."],
];

export const stockEntryDocApi = (type: StockEntryType, companyId: number, branchId: number, userId: number): DocApi => ({
  lookups: async () => toPLookups(await stockEntryApi.lookups({ companyId, branchId, entryType: type, userId })),
  list: (p) => stockEntryApi.list({ ...p, entryType: type }) as any,
  get: (id, c) => stockEntryApi.get(id, c) as unknown as Promise<PDoc>,
  create: (b) => stockEntryApi.create({ ...b, entryType: type }) as any,
  update: (id, c, b) => stockEntryApi.update(id, c, { ...b, entryType: type }) as any,
  remove: (id, c, u) => stockEntryApi.remove(id, c, u ?? userId),
  action: (id, c, action, b) => (action === "reverse"
    ? stockEntryApi.reverse(id, c, userId, String(b.reason ?? ""), b.date ? String(b.date) : undefined)
    : stockEntryApi.confirm(id, c, userId)) as any,
});

export function stockEntryConfig(type: StockEntryType, fyCode: string, api: DocApi, lookupsOf: () => PLookups | null): DocConfig<StockForm> {
  const T = TYPE_TEXT[type], isTransfer = type === "TRANSFER", isAdjust = type === "ADJUSTMENT", isReturn = type === "ISSUE_RETURN", isMade = type === "FINISHED_GOODS", isCount = type === "PHYSICAL";
  return {
    kind: "stock-entry", api, title: T.title, singular: T.singular, statusOptions: STOCK_ENTRY_OPTIONS,
    emptyForm: (lk) => ({
      numberSeriesId: "", docNumber: "", entryDate: defaultDate(lk.fiscalYears.find((y) => y.code === fyCode)), locationId: "", toLocationId: "",
      direction: isAdjust ? "DECREASE" : "", reason: isAdjust ? "PHYSICAL_COUNT" : "", issuedTo: "", issueEntryId: "", remarks: "", bomId: "", bomQty: "", lines: [blankLine()], costs: [],
    }),
    toForm: (d: PDoc, lk) => {
      const prods = new Map(lk.products.map((x) => [String(x.id), x]));
      return {
        numberSeriesId: str(d.numberSeriesId), docNumber: str(d.entryNumber), entryDate: str(d.entryDate), locationId: str(d.locationId), toLocationId: str(d.toLocationId),
        direction: str(d.direction), reason: str(d.reason), issuedTo: str(d.issuedTo), issueEntryId: str(d.issueEntryId), remarks: str(d.remarks),
        bomId: str((d as any).bomId), bomQty: (d as any).bomQty ? String(Number((d as any).bomQty)) : "",
        lines: d.lines.length ? d.lines.map((l) => lineFromDoc(l, prods.get(str(l.productId)))) : [blankLine()],
        costs: ((d as any).costs ?? []).map((c: any) => ({ generalLedgerId: str(c.generalLedgerId), amount: str(Number(c.amount)), remarks: str(c.remarks), purchaseBillId: c.purchaseBillId ? str(c.purchaseBillId) : "", billLabel: c.billNo ? `Bill ${c.billNo}` : "" })),
      };
    },
    toPayload: (f, doc) => {
      const prods = new Map(lookupsOf()!.products.map((x) => [String(x.id), x]));
      return {
        entryDate: f.entryDate, fiscalYear: fyCode, remarks: f.remarks.trim() || null,
        locationId: f.locationId ? Number(f.locationId) : null,
        ...(isTransfer ? { toLocationId: Number(f.toLocationId) } : isAdjust ? { direction: f.direction, reason: f.reason } : isReturn ? { issuedTo: f.issuedTo.trim() || null, issueEntryId: Number(f.issueEntryId) } : isMade ? { issueEntryId: Number(f.issueEntryId), costs: f.costs.filter((c) => !isBlankCost(c)).map((c) => ({ generalLedgerId: Number(c.generalLedgerId), purchaseBillId: c.purchaseBillId ? Number(c.purchaseBillId) : null, amount: Number(c.amount), remarks: c.remarks.trim() || null })) } : isCount ? {} : { issuedTo: f.issuedTo.trim() || null }),
        ...(type === "ISSUE" ? { bomId: f.bomId ? Number(f.bomId) : null, bomQty: f.bomId ? f.bomQty : null } : {}),
        ...(doc ? { entryNumber: doc.entryNumber, numberSeriesId: doc.numberSeriesId ?? null } : { entryNumber: f.docNumber.trim() || null, numberSeriesId: f.numberSeriesId ? Number(f.numberSeriesId) : null }),
        // quantity, unit and tracking only: a finished goods receipt is costed on the server from its issue and its factory costs
        lines: f.lines.filter((l) => !isBlankLine(l)).map((l) => {
          const row = lineToPayload(l, prods.get(l.productId), "sales") as Record<string, unknown>;
          return { productId: row.productId, altQty: row.altQty, altUnitId: row.altUnitId, qty: row.qty, unitId: row.unitId, batchNo: row.batchNo ?? null, expiryDate: row.expiryDate ?? null };
        }),
      };
    },
    validate: (f, lk) => {
      const e: Errors = {};
      e.entryDate = dateErr(`${T.title} date`, f.entryDate, true);
      if (isTransfer) {
        if (!f.toLocationId) e.toLocationId = "Choose where the goods go.";
        else if (f.toLocationId === f.locationId) e.toLocationId = "From and To must be different locations.";
      } else if (isReturn) {
        if (!f.issueEntryId) e.issueEntryId = "Choose the issue the goods come back from.";
      } else if (isMade) {
        if (!f.issueEntryId) e.issueEntryId = "Choose the issue the materials came from.";
        const ce = costError(f.costs); if (ce) e.costs = ce;
      } else if (!isAdjust) {
        if (type === "ISSUE" && !f.issuedTo.trim()) e.issuedTo = "Say who the goods are issued to.";
      } else {
        if (!f.direction) e.direction = "Choose increase or decrease.";
        if (!f.reason) e.reason = "Choose the reason.";
      }
      if (f.bomId && !(Number(f.bomQty) > 0)) e.bomQty = "Enter the quantity to make.";
      const prods = new Map(lk.products.map((x) => [String(x.id), x]));
      Object.assign(e, validateLines(f.lines, prods, { rate: "optional", tracking: true, counted: isCount, units: new Map(lk.units.map((unit) => [unit.id, unit])) }));
      if (!e.lines && f.lines.some((l) => l.productId && prods.get(l.productId)?.type !== "STOCK")) e.lines = "Only stock items can be moved, adjusted, issued, returned or received.";
      return e;
    },
    editable: (d) => !d.isConfirmed, deletable: (d) => !d.isConfirmed, label: (d) => d.entryNumber,
  };
}

export default function StockEntryEntry(p: SalesScreenProps & EntryTabProps<StockForm, PLookups> & { type: StockEntryType }) {
  const T = TYPE_TEXT[p.type], isTransfer = p.type === "TRANSFER", isAdjust = p.type === "ADJUSTMENT", isReturn = p.type === "ISSUE_RETURN", isMade = p.type === "FINISHED_GOODS", isCount = p.type === "PHYSICAL";
  const dlg = useDialog();
  const api = useMemo(() => stockEntryDocApi(p.type, p.companyId, p.branchId, p.userId), [p.type, p.companyId, p.branchId, p.userId]);
  const lkRef = useMemo(() => ({ current: null as ReturnType<typeof useDocScreen>["lookups"] }), []);
  const cfg = useMemo(() => stockEntryConfig(p.type, p.fyCode, api, () => lkRef.current), [p.type, p.fyCode, api, lkRef]);
  const restored = useRef(p.hookSnapRef.current);
  const localDirty = useRef(false);
  const ec = useEntryControl(p.companyId, T.docType);
  const s = useDocScreen<StockForm>(cfg, { companyId: p.companyId, branchId: p.branchId, fyCode: p.fyCode, userId: p.userId, calendar: p.calendar }, {
    setStatus: p.setStatus, dirtyRef: localDirty, externalMessage: p.externalMessage, hints: HINTS,
    sharedLookups: p.lookups, skipList: true, initialDocId: p.docId, initialForm: p.initialForm, restore: restored.current, snapshotRef: p.hookSnapRef,
    onNew: () => p.onNew(), onDeleted: () => p.onClose(p.tabId), onListChanged: p.onListChanged,
  });
  lkRef.current = s.lookups;
  useEffect(() => { p.onMeta(p.tabId, { title: s.doc ? String(s.doc.entryNumber) : `New ${T.singular}`, dirty: s.dirty, docId: s.doc?.id ?? p.docId ?? null }); }, [s.doc?.entryNumber, s.doc?.id, s.dirty, p.tabId]); // eslint-disable-line react-hooks/exhaustive-deps
  const f = s.form, lk = s.lookups, doc = s.doc, ro = s.readOnly;
  const products = useMemo(() => new Map((lk?.products ?? []).map((x) => [String(x.id), x])), [lk]);
  const stockLookups = useMemo(() => (lk ? { ...lk, products: lk.products.filter((x) => x.type === "STOCK") } : lk), [lk]);

  // a return is made against one of the issues that still has goods to bring back
  const [openIssues, setOpenIssues] = useState<OpenIssue[]>([]);
  useEffect(() => {
    if (!isReturn) return;
    let live = true;
    stockEntryApi.openIssues(p.companyId, p.branchId).then((r) => { if (live) setOpenIssues(r); }, () => {});
    return () => { live = false; };
  }, [isReturn, p.companyId, p.branchId, doc?.id, doc?.state]);
  // a finished goods receipt is made out of one issue that has not been used yet
  const [receiptIssues, setReceiptIssues] = useState<ReceiptIssue[]>([]);
  const [costBills, setCostBills] = useState<CostBill[]>([]);
  const [ledgers, setLedgers] = useState<{ id: number; code: string; name: string }[]>([]);
  useEffect(() => {
    if (!isMade) return;
    let live = true;
    stockEntryApi.issuesForReceipt(p.companyId, p.branchId, doc?.id).then((r) => { if (live) setReceiptIssues(r); }, () => {});
    stockEntryApi.costBills(p.companyId, p.branchId, doc?.id).then((r) => { if (live) setCostBills(r); }, () => {});
    stockEntryApi.costLedgers(p.companyId).then((r) => { if (live) setLedgers(r); }, () => {});
    return () => { live = false; };
  }, [isMade, p.companyId, p.branchId, doc?.id, doc?.state]);
  const pickReceiptIssue = (id: string) => {
    const iss = receiptIssues.find((o) => String(o.id) === id);
    const patch: Partial<StockForm> = { issueEntryId: id };
    if (iss?.locationId && !f?.locationId) patch.locationId = String(iss.locationId);
    // an issue loaded from a BOM says what is being made: fill that line, but never over something typed by hand
    const prev = receiptIssues.find((o) => String(o.id) === f?.issueEntryId);
    const filled = (f?.lines ?? []).filter((l) => !isBlankLine(l));
    const untouched = !filled.length || (filled.length === 1 && filled[0].productId === String(prev?.madeProductId) && Number(filled[0].qty) === Number(prev?.madeQty));
    if (untouched) {
      const prod = lk?.products.find((x) => x.id === iss?.madeProductId);
      patch.lines = [prod ? { ...blankLine(), productId: String(prod.id), qty: String(Number(iss!.madeQty)), unitId: String(prod.baseUnitId ?? "") } : blankLine()];
    }
    s.patch(patch);
    s.clearError("issueEntryId", "lines");
  };
  const pickIssue = (id: string) => {
    const iss = openIssues.find((o) => String(o.id) === id);
    if (!iss || !lk) { s.patch({ issueEntryId: id }); return; }
    const unitOf = (productId: number) => String(lk.products.find((x) => x.id === productId)?.baseUnitId ?? "");
    s.patch({
      issueEntryId: id, locationId: iss.locationId ? String(iss.locationId) : "", issuedTo: iss.issuedTo ?? "",
      lines: iss.lines.map((l) => ({ ...blankLine(), productId: String(l.productId), qty: String(Number(l.remaining)), unitId: l.unitId ? String(l.unitId) : unitOf(l.productId), batchNo: l.batchNo ?? "", expiryDate: l.expiryDate ?? "" })),
    });
    s.clearError("issueEntryId", "lines");
  };

  const state: string = doc?.state ?? "DRAFT";

  // a stock issue can take its material lines from a BOM: quantity per BOM x (to make / BOM output)
  const isIssue = p.type === "ISSUE";
  const [boms, setBoms] = useState<BomRow[]>([]);
  useEffect(() => {
    if (!isIssue) return;
    let live = true;
    bomApi.list(p.companyId).then((r) => { if (live) setBoms(r); }, () => {});
    return () => { live = false; };
  }, [isIssue, p.companyId]);
  const loadBom = async () => {
    if (!f || !lk || !f.bomId) return;
    const bom = boms.find((b) => String(b.id) === f.bomId), make = Number(f.bomQty);
    if (!bom || !(make > 0)) { void dlg.warning("Enter the quantity to make, then load.", { title: "Load from BOM" }); return; }
    if (f.lines.some((l) => !isBlankLine(l)) && !(await dlg.confirm("Replace the lines on this issue with the BOM's materials?", { confirmLabel: "Replace" }))) return;
    try {
      const d = await bomApi.get(bom.id, p.companyId);
      const lines = d.lines.map((l) => {
        const prod = lk.products.find((x) => String(x.id) === String(l.productId));
        const scale = 10 ** (lk.units.find((u) => u.id === prod?.baseUnitId)?.decimalPlaces ?? 3);
        // rounded up to the unit's decimals, so the issue is never short of the recipe
        const qty = Math.ceil((Number(l.qty) * make / Number(d.outputQty)) * scale - 1e-6) / scale;
        return { ...blankLine(), productId: String(l.productId), qty: String(qty), unitId: String(prod?.baseUnitId ?? "") };
      });
      s.patch({ lines });
      s.clearError("lines", "bomQty");
    } catch (e) { void dlg.error((e as Error).message, { title: "Load from BOM" }); }
  };

  // physical count: what the books hold in the chosen location on the count date
  const [sheet, setSheet] = useState<{ key: string; rows: CountSheetRow[] } | null>(null);
  const sheetKey = isCount && state === "DRAFT" && f?.entryDate && !dateErr("Date", f.entryDate, true) ? `${f.locationId}|${f.entryDate}` : "";
  useEffect(() => {
    if (!sheetKey) return;
    let live = true;
    const [loc, date] = sheetKey.split("|");
    stockEntryApi.countSheet(p.companyId, p.branchId, loc ? Number(loc) : null, date).then((rows) => { if (live) setSheet({ key: sheetKey, rows }); }, () => {});
    return () => { live = false; };
  }, [sheetKey, p.companyId, p.branchId, doc?.id]);
  const bookKey = (productId: unknown, batchNo: unknown) => `${productId}|${String(batchNo ?? "").trim()}`;
  // a draft shows the books as they are now; a confirmed count keeps what it was compared with
  const book = useMemo(() => {
    if (!isCount) return null;
    if (state !== "DRAFT") return new Map(((doc?.lines ?? []) as any[]).map((l) => [bookKey(l.productId, l.batchNo), Number(l.bookQty ?? 0)]));
    return sheet && sheet.key === sheetKey ? new Map(sheet.rows.map((r) => [bookKey(r.productId, r.batchNo), Number(r.qty)])) : null;
  }, [isCount, state, doc, sheet, sheetKey]);
  const bookOf = (l: LineRow) => (book ? book.get(bookKey(l.productId, l.batchNo)) ?? 0 : null);
  const loadBook = () => {
    if (!f || !lk || !sheet || sheet.key !== sheetKey) return;
    const have = new Set(f.lines.map((l) => bookKey(l.productId, l.batchNo)));
    const add = sheet.rows.filter((r) => !have.has(bookKey(r.productId, r.batchNo))).map((r) => {
      const prod = lk.products.find((x) => x.id === r.productId);
      return blankLine({ productId: String(r.productId), batchNo: r.batchNo ?? "", expiryDate: prod?.tracksExpiry ? r.expiryDate ?? "" : "" });
    });
    if (!add.length) { void dlg.warning(sheet.rows.length ? "Every item the books hold here is already on the count." : "The books hold no stock in this location on this date. Add the items you found by hand.", { title: "Load book stock" }); return; }
    s.patch({ lines: [...f.lines.filter((l) => !isBlankLine(l)), ...add] });
    s.clearError("lines");
  };
  const reverse = async () => {
    if (!doc) return;
    const reason = await dlg.prompt(<>Reason for reversing <b className="font-mono">{doc.entryNumber}</b>. The stock goes back to where it was; the entry stays on record.</>, { title: `Reverse ${T.singular}`, label: "Reason", required: true, confirmLabel: "Continue" });
    if (!reason) return;
    const date = await dlg.prompt("Date of the reversal (AD, YYYY-MM-DD). It must fall in an open period.", { title: "Reversal date", label: "Date", required: true, confirmLabel: "Continue", defaultValue: defaultDate(lk?.fiscalYears.find((y) => y.code === doc.fiscalYear)) });
    if (!date) return;
    const bad = dateErr("Reversal date", date, true);
    if (bad) { void dlg.warning(bad, { title: "Reversal date" }); return; }
    s.run({ action: "reverse", payload: { reason, date }, title: `Reverse ${T.singular}?`, body: <>Reverse <b className="font-mono">{doc.entryNumber}</b> on {date}? The opposite stock movements are written.</>, button: "Reverse", danger: true, done: (d) => `Reversed ${d.entryNumber}` });
  };
  const actions = doc && (
    <>
      {state === "DRAFT" && <FooterIconButton primary icon={CheckCheck} label="Confirm" onClick={() => s.run({ action: "confirm", title: `Confirm ${T.singular}?`, body: <>Confirm <b className="font-mono">{doc.entryNumber}</b>? {isCount ? "Only the differences from the books move the stock" : "The stock moves"} now and the entry can no longer be edited or deleted.</>, button: "Confirm", done: (d) => `Confirmed ${d.entryNumber}` })} />}
      {state === "CONFIRMED" && <FooterIconButton icon={RotateCcw} label="Reverse" onClick={() => void reverse()} />}
    </>
  );

  const shell = useEntryShell({ storageKey: T.storage, docId: doc?.id, errors: s.errors, partyField: "locationId" });
  const productInfo = useProductInfo(p.companyId, p.branchId, f?.lines[shell.focusLine]?.productId ?? "");
  if (!f || !lk || !stockLookups) return <section data-purchase-document className="grid min-h-0 flex-1 place-items-center text-slate-500">Loading…</section>;
  const headerDone = Object.entries(cfg.validate(f, lk)).every(([key, message]) => !message || /^L\./.test(key) || key === "lines");
  const fmtDate = (v: string) => (v ? (p.calendar === "BS" ? adToBs(v) ?? v : v) : "—");
  const qtyTotal = f.lines.filter((l) => !isBlankLine(l)).reduce((a, l) => a + (Number(l.qty) || 0), 0);
  const locs = lk.locations.filter((l) => l.isActive || String(l.id) === f.locationId || String(l.id) === f.toLocationId);
  const locName = (id: string) => lk.locations.find((l) => String(l.id) === id)?.name;
  const locSelect = (name: string, label: string, value: string, key: "locationId" | "toLocationId", none: string) => (
    <SelectInput name={name} label={label} value={value} disabled={ro} onChange={(v) => { s.patch({ [key]: v } as Partial<StockForm>); s.clearError("locationId", "toLocationId"); }}>
      <option value="">{none}</option>
      {locs.map((l) => <option key={l.id} value={String(l.id)}>{l.name}</option>)}
    </SelectInput>
  );
  const issueNo = doc?.issueEntryNumber ?? openIssues.find((o) => String(o.id) === f.issueEntryId)?.entryNumber ?? receiptIssues.find((o) => String(o.id) === f.issueEntryId)?.entryNumber ?? "";
  const costing = (doc as any)?.costing as null | { materials: string; unitCost: string | null; problem: string | null } | undefined;
  const pickedIssue = receiptIssues.find((o) => String(o.id) === f.issueEntryId);
  const materialsNow = costing ? Number(costing.materials) : pickedIssue ? Number(pickedIssue.materials) : null;
  const diffs = isCount ? f.lines.filter((l) => !isBlankLine(l)).map((l) => { const counted = effectiveQty(l, products.get(l.productId)), b = bookOf(l); return b === null || counted === "" ? 0 : Number((Number(counted) - b).toFixed(6)); }) : [];
  const shortLines = diffs.filter((d) => d < 0).length, excessLines = diffs.filter((d) => d > 0).length;
  const summaryItems = isReturn ? [`Return of ${issueNo || "…"} → ${locName(f.locationId) ?? "No location"}`, `${T.title} ${doc ? String(doc.entryNumber) : f.docNumber || "—"}`, fmtDate(f.entryDate)]
    : isMade ? [`From ${issueNo || "…"} → ${locName(f.locationId) ?? "No location"}`, `${T.title} ${doc ? String(doc.entryNumber) : f.docNumber || "—"}`, fmtDate(f.entryDate)]
    : isTransfer
    ? [`${locName(f.locationId) ?? "No location"} → ${locName(f.toLocationId) ?? "…"}`, `${T.title} ${doc ? String(doc.entryNumber) : f.docNumber || "—"}`, fmtDate(f.entryDate)]
    : [isAdjust ? `${f.direction === "INCREASE" ? "Increase" : "Decrease"} · ${reasonLabel(f.reason)}` : `${locName(f.locationId) ?? "No location"}${f.issuedTo.trim() ? ` · ${f.issuedTo.trim()}` : ""}`, `${T.title} ${doc ? String(doc.entryNumber) : f.docNumber || "—"}`, fmtDate(f.entryDate)];
  return (
    <>
      <EntryFrame shell={shell} partyLabel="Location" partyName={locName(f.locationId)}
        notice={state !== "DRAFT" && <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[12px] text-amber-800">
          {state === "REVERSED" ? `This ${T.singular} was reversed${doc?.reversalReason ? `: ${doc.reversalReason}` : ""}.` : `A confirmed ${T.singular} is final: the stock has moved. To correct it, reverse it and enter a new one.`}</p>}
        onFormKeyDown={(e) => shell.formKeyDown(e, { headerDone, ro })}
        summary={<HeaderSummary shell={shell} items={summaryItems} />}
        header={<WideHeader>
          <HField label={`${T.title} No`} span={2}><NumberField bare label={`${T.title} No`} documentType={T.docType} companyId={p.companyId} branchId={p.branchId} fyCode={p.fyCode} userId={p.userId} existingNumber={doc ? String(doc.entryNumber) : undefined} readOnly={ro} seriesId={f.numberSeriesId} number={f.docNumber} onChange={(c) => s.patch(c)} /></HField>
          <HField label="Date" span={2} required error={s.err("entryDate")}><DateInput fieldName="entryDate" value={f.entryDate} onChange={(v) => { s.patch({ entryDate: v }); s.clearError("entryDate"); }} calendar={p.calendar} hasError={!!s.err("entryDate")} onBlurField={() => {}} disabled={ro} /></HField>
          {isTransfer ? <>
            <HField label="From location" span={3}>{locSelect("locationId", "From location", f.locationId, "locationId", "No location (stock without one)")}</HField>
            <HField label="To location" span={3} required error={s.err("toLocationId")}>{locSelect("toLocationId", "To location", f.toLocationId, "toLocationId", "Choose location")}</HField>
          </> : isReturn ? <>
            <HField label="Issue" span={3} required error={s.err("issueEntryId")}>
              <SelectInput name="issueEntryId" label="Issue" value={f.issueEntryId} disabled={ro || !!doc} onChange={pickIssue}>
                <option value="">Choose issue</option>
                {doc?.issueEntryId && !openIssues.some((o) => String(o.id) === f.issueEntryId) && <option value={f.issueEntryId}>{doc.issueEntryNumber}</option>}
                {openIssues.map((o) => <option key={o.id} value={String(o.id)}>{o.entryNumber}{o.issuedTo ? ` · ${o.issuedTo}` : ""}{o.entryDate ? ` · ${fmtDate(o.entryDate)}` : ""}</option>)}
              </SelectInput>
            </HField>
            <HField label="Return to location" span={3}>{locSelect("locationId", "Return to location", f.locationId, "locationId", "No location (stock without one)")}</HField>
            <HField label={T.takenBy} span={2}><TextInput name="issuedTo" label={T.takenBy} value={f.issuedTo} onChange={(v) => s.patch({ issuedTo: v })} readOnly={ro} max={100} /></HField>
          </> : isMade ? <>
            <HField label="Issue used" span={3} required error={s.err("issueEntryId")}>
              <SelectInput name="issueEntryId" label="Issue used" value={f.issueEntryId} disabled={ro || !!doc} onChange={pickReceiptIssue}>
                <option value="">Choose issue</option>
                {doc?.issueEntryId && !receiptIssues.some((o) => String(o.id) === f.issueEntryId) && <option value={f.issueEntryId}>{doc.issueEntryNumber}</option>}
                {receiptIssues.map((o) => <option key={o.id} value={String(o.id)}>{o.entryNumber}{o.issuedTo ? ` · ${o.issuedTo}` : ""}{o.entryDate ? ` · ${fmtDate(o.entryDate)}` : ""}</option>)}
              </SelectInput>
            </HField>
            <HField label="Receive into location" span={3}>{locSelect("locationId", "Receive into location", f.locationId, "locationId", "No location (stock without one)")}</HField>
          </> : isCount ? <>
            <HField label="Location counted" span={3}>{locSelect("locationId", "Location counted", f.locationId, "locationId", "No location (stock without one)")}</HField>
            {!ro && <HField label="Book stock" span={2}><button type="button" data-nav className="btn w-full justify-center" disabled={!sheet || sheet.key !== sheetKey} onClick={loadBook} title="Add every item the books hold in this location, ready for counting"><ClipboardList size={14} /> Load items</button></HField>}
          </> : !isAdjust ? <>
            <HField label="From location" span={3}>{locSelect("locationId", "From location", f.locationId, "locationId", "No location (stock without one)")}</HField>
            <HField label={T.takenBy} span={3} required={p.type === "ISSUE"} error={s.err("issuedTo")}><TextInput name="issuedTo" label={T.takenBy} value={f.issuedTo} onChange={(v) => { s.patch({ issuedTo: v }); s.clearError("issuedTo"); }} readOnly={ro} error={s.err("issuedTo")} max={100} /></HField>
            {isIssue && <>
              <HField label="BOM" span={4}>
                <SelectInput name="bomId" label="BOM" value={f.bomId} disabled={ro} onChange={(v) => { s.patch({ bomId: v, bomQty: v ? f.bomQty : "" }); s.clearError("bomQty"); }}>
                  <option value="">No BOM</option>
                  {boms.filter((b) => b.isActive || String(b.id) === f.bomId).map((b) => <option key={b.id} value={String(b.id)}>{b.productCode} · {b.productName} · {b.name}</option>)}
                </SelectInput>
              </HField>
              {f.bomId && <HField label={`Quantity to make ${boms.find((b) => String(b.id) === f.bomId)?.unitCode ?? ""}`} span={2} required error={s.err("bomQty")}><TextInput name="bomQty" label="Quantity to make" value={f.bomQty} onChange={(v) => { s.patch({ bomQty: v }); s.clearError("bomQty"); }} readOnly={ro} error={s.err("bomQty")} max={18} /></HField>}
              {f.bomId && !ro && <HField label="Materials" span={2}><button type="button" data-nav className="btn w-full justify-center" onClick={() => void loadBom()}><ClipboardList size={14} /> Load from BOM</button></HField>}
            </>}
          </> : <>
            <HField label="Location" span={3}>{locSelect("locationId", "Location", f.locationId, "locationId", "No location (stock without one)")}</HField>
            <HField label="Adjustment" span={2} required error={s.err("direction")}>
              <SelectInput name="direction" label="Adjustment" value={f.direction} disabled={ro} onChange={(v) => { s.patch({ direction: v }); s.clearError("direction"); }}>
                <option value="DECREASE">Decrease (stock goes out)</option><option value="INCREASE">Increase (stock comes in)</option>
              </SelectInput>
            </HField>
            <HField label="Reason" span={2} required error={s.err("reason")}>
              <SelectInput name="reason" label="Reason" value={f.reason} disabled={ro} onChange={(v) => { s.patch({ reason: v }); s.clearError("reason"); }}>
                {REASONS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
              </SelectInput>
            </HField>
          </>}
        </WideHeader>}
        lines={<LinesGrid fill kind="challan" compactTracking lines={f.lines} onChange={(lines) => s.patch({ lines })} lookups={stockLookups} products={products} readOnly={ro} errors={s.errors} calendar={p.calendar} clearError={s.clearError} contextKey={String(p.companyId)} hideCols={["r", "amt", "lc", "terms", "net", "link"] as ColKey[]} bookQty={isCount ? bookOf : undefined} />}
        below={<div className="shrink-0 space-y-2">
          {isMade && <FactoryCosts rows={f.costs} ledgers={ledgers} bills={costBills} onChange={(costs) => { s.patch({ costs }); s.clearError("costs"); }} readOnly={ro} error={s.err("costs")}
            materials={materialsNow} qty={qtyTotal} unitCost={state !== "DRAFT" && costing?.unitCost ? Number(costing.unitCost) : null} confirmed={state !== "DRAFT"} />}
          {isMade && pickedIssue?.unknownCost && state === "DRAFT" && <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[12px] text-amber-800">Some materials on this issue had no cost on record when they were issued, so the receipt cannot be confirmed with it.</p>}
          {ec("remarks").show && <RemarksTable required={ec("remarks").mandatory} value={f.remarks} onChange={(v) => s.patch({ remarks: v })} readOnly={ro} companyId={p.companyId} error={s.err("remarks")} />}
        </div>}
        partyPanel={<div className="space-y-0.5 px-2 py-1.5 text-[12px] text-slate-600">
          {isReturn
            ? <><div className="flex justify-between"><span>Issue</span><span className="font-semibold text-ink">{issueNo || "—"}</span></div><div className="flex justify-between"><span>Return to</span><span className="font-semibold text-ink">{locName(f.locationId) ?? "No location"}</span></div></>
            : isMade
            ? <><div className="flex justify-between"><span>Issue</span><span className="font-semibold text-ink">{issueNo || "—"}</span></div><div className="flex justify-between"><span>Receive into</span><span className="font-semibold text-ink">{locName(f.locationId) ?? "No location"}</span></div></>
            : isTransfer
            ? <><div className="flex justify-between"><span>From</span><span className="font-semibold text-ink">{locName(f.locationId) ?? "No location"}</span></div><div className="flex justify-between"><span>To</span><span className="font-semibold text-ink">{locName(f.toLocationId) ?? "—"}</span></div></>
            : isCount
            ? <><div className="flex justify-between"><span>Location</span><span className="font-semibold text-ink">{locName(f.locationId) ?? "No location"}</span></div><div className="flex justify-between"><span>Short lines</span><span className="font-semibold text-rose-700">{shortLines}</span></div><div className="flex justify-between"><span>Excess lines</span><span className="font-semibold text-emerald-700">{excessLines}</span></div></>
            : <><div className="flex justify-between"><span>Location</span><span className="font-semibold text-ink">{locName(f.locationId) ?? "No location"}</span></div>
              {isAdjust ? <div className="flex justify-between"><span>Reason</span><span>{reasonLabel(f.reason)}</span></div> : <div className="flex justify-between"><span>{T.takenBy}</span><span className="truncate">{f.issuedTo.trim() || "—"}</span></div>}</>}
        </div>}
        stockPanel={<ProductInfoPanel lookups={lk} productId={f.lines[shell.focusLine]?.productId ?? ""} info={productInfo} calendar={p.calendar} currentRate="" stockScope={{ locationId: f.locationId ? Number(f.locationId) : null, batchNo: f.lines[shell.focusLine]?.batchNo }} />}
        ledger={<p className="px-3 py-2 text-[12px] text-slate-500">Stock entries do not touch the ledger.</p>}
        footerMain={<CountStrip items={[["Lines", f.lines.filter((l) => !isBlankLine(l)).length], ...(isCount ? [["Short", shortLines], ["Excess", excessLines]] as [string, number][] : [["Total qty", qtyTotal] as [string, number]]), ...(isMade && materialsNow !== null ? [["Total cost", (materialsNow + f.costs.reduce((a, c) => a + (Number(c.amount) || 0), 0)).toFixed(2)] as [string, string]] : []), ["Status", state === "DRAFT" ? "Draft" : state === "REVERSED" ? "Reversed" : "Confirmed"]]} />}
        footerButtons={<EntryButtons s={s} doc={doc} ro={ro} canEdit={!!doc && cfg.editable(doc)} canDelete={!!doc && cfg.deletable(doc)} onNew={() => p.onNew()} onClose={p.onClose} tabId={p.tabId} actions={actions} />} />
      {s.dialog && <Dialog spec={s.dialog} onClose={() => s.setDialog(null)} />}
      {s.help && <ShortcutsOverlay onClose={() => s.setHelp(false)} shortcuts={HELP} />}
    </>
  );
}
