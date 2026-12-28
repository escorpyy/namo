import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { assertMandatory, entryControlsOf, ruleOutcome } from "../entryControl";
import { withInitialPostedChildInsert } from "../../db/audit";
import * as S from "../../db/schema";
import { HttpError } from "../../routes/_util";
import { guardPeriod, type LockOverride } from "../periodLock";
import { type Actor, type Opts, type Tx, addDays, assertBranch, assertDateOrder, assertDecimalPlaces, assertVendorLedger, idList, inActorTx, inTx, optDate, parseDate, resolveFiscalYear, today } from "./common";
import { numberForSave } from "../numberSeries";
import { assertMandatoryTerms, recalcTerms, saveTerms, type TermInput } from "./docTerms";
import { assertLinesMatchPurchaseType } from "./billTypes";
import { allocate, landed } from "./landed";
import { importCostBasis } from "./importCostBasis";
import { assertBasicAmountVariance, resolveLines, type LineInput } from "./lines";
import { ZERO, fmt, mul, roundTo, toMicro, type Micro } from "./money";
import { recordMovements, reverseMovements } from "../stockLedger";
import { billedByChallanLine, billedByOrderLine, pending, withTolerance } from "./quantities";
import { assertGlEntryAllowed } from "../glEntryControl";

// PURCHASE BILL: the vendor's invoice. This is the document that hits the books.
//
//   save (draft) ─ prices terms, splits landed cost, totals ─▶ post (journal voucher) ─▶ reverse (if wrong)
//
// Posting writes ONE journal voucher:
//   Dr  each line's purchase ledger (stock: StockDetail.purchaseGLId, non-stock/service: its purchaseGLId, asset: assetGLId)  basic amount
//   Dr / Cr  each billing term's own ledger (additive = Dr, deductive = Cr)                                                    term amount
//   Cr  the vendor ledger                                                                                                      total
// Landed cost (freight, duty spread over lines) is for STOCK VALUATION only: the charges are booked once, to their own
// ledgers, and never double-counted into the purchase ledger.
//
// An ADDITIONAL bill (mainBillId set) books charges that arrive after the main bill (import duty, clearing, ...).
// It has no lines; its distributing terms re-value the MAIN bill's lines once it is posted.

export type BillLineInput = LineInput & {
  foreignRate?: string | number | null; // IMPORT bill in a foreign currency: the rate typed in that currency
  foreignAmount?: string | number | null; // manual amount in the import currency, when supplied
  challanLineId?: number | null; // the challan line this bills
  purchaseOrderLineId?: number | null; // the order line this bills (reachable through the challan line too)
  locationId?: number | null;
  batchNo?: string | null;
  manufactureDate?: string | Date | null;
  expiryDate?: string | Date | null;
};

export type ImportDetailInput = Partial<{
  customsDeclarationNo: string; customsDeclarationDate: string | Date; customsOffice: string; countryOfOrigin: string;
  lcNo: string; lcDate: string | Date; lcBankName: string;
  transportMode: "ROAD" | "AIR" | "RAIL" | "OTHER"; blAwbNo: string; blAwbDate: string | Date; transporterName: string; vehicleNo: string; lrNo: string; lrDate: string | Date;
  importPermitNo: string; importPermitDate: string | Date;
  currencyCode: string; exchangeRate: string | number; foreignInvoiceAmount: string | number;
}>;

export type PurchaseBillInput = {
  id?: number; // present = edit this draft
  companyId: number;
  branchId: number;
  invoiceNumber?: string;
  invoiceDate: string | Date;
  fiscalYear?: string;
  numberSeriesId?: number | null; // which number series to number it from (blank = the user's default series)
  invoiceType?: "LOCAL" | "IMPORT";
  purchaseType?: "GOODS_PURCHASE_OTHERS" | "GOODS_PURCHASE_CAPITAL" | "SERVICE_PURCHASE_OTHERS" | "SERVICE_PURCHASE_CAPITAL";
  vendorGLId: number;
  subLedgerId?: number | null;
  agentId?: number | null;
  vendorInvoiceNo?: string | null;
  vendorInvoiceDate?: string | Date | null;
  purchaseChallanId?: number | null;
  purchaseOrderId?: number | null;
  mainBillId?: number | null; // set = this is an ADDITIONAL bill of that (posted) main bill
  importCostForBillId?: number | null; // service invoice contributes its tax-exclusive basic amount to an import goods bill
  importCostAllocationBasis?: "VALUE" | "QUANTITY";
  importCostTreatment?: "CIF" | "LANDED_ONLY";
  dueDays?: number;
  dueDate?: string | Date | null; // blank = invoiceDate + dueDays
  remarks?: string | null;
  tdsApplicable?: boolean; // tax is to be deducted at source when this bill is paid (a marker only)
  lines: BillLineInput[];
  terms?: TermInput[];
  importDetail?: ImportDetailInput | null;
};

type QtyOpts = { tolerancePercent?: number };
// ERP-025: a document dated on or before the company lock date cannot be created, changed or deleted (the database refuses it). With the
// lock password and a reason the caller can override that for THIS call only; see server/services/periodLock.ts.
export type LockOpts = { lockOverride?: LockOverride | null };

async function lockBill(tx: Tx, id: number) {
  const [b] = await tx.select().from(S.purchaseBill).where(eq(S.purchaseBill.id, id)).for("update");
  if (!b) throw new HttpError(404, "Purchase bill not found.");
  return b;
}

async function assertImportCostTarget(tx: Tx, companyId: number, branchId: number, targetId: number) {
  const [target] = await tx.select().from(S.purchaseBill).where(and(eq(S.purchaseBill.id, targetId), eq(S.purchaseBill.companyId, companyId))).for("update");
  if (!target) throw new HttpError(404, "Goods bill not found in this company.", "importCostForBillId");
  if (target.branchId !== branchId) throw new HttpError(400, "Link the service bill to a goods bill in the same branch.", "importCostForBillId");
  if (!target.purchaseType.startsWith("GOODS_PURCHASE_") || target.mainBillId || target.reversalOfId) {
    throw new HttpError(400, "Linked service costs must point to a main goods bill (local or import).", "importCostForBillId");
  }
  const [reversal] = await tx.select({ id: S.purchaseBill.id }).from(S.purchaseBill).where(and(eq(S.purchaseBill.reversalOfId, target.id), eq(S.purchaseBill.isPosted, true)));
  if (!target.isPosted || reversal) throw new HttpError(409, "Post and keep the goods bill active before linking service costs.", "importCostForBillId");
  return target;
}

// Billed qty (this bill + every other standing bill) may not exceed what the challan line received / the order line ordered.
async function checkBillQuantities(tx: Tx, billId: number, lines: { lineNumber: number; qty: Micro; challanLineId: number | null; purchaseOrderLineId: number | null }[], tol?: number) {
  const clIds = [...new Set(lines.map((l) => l.challanLineId).filter((x): x is number => !!x))];
  const olIds = [...new Set(lines.map((l) => l.purchaseOrderLineId).filter((x): x is number => !!x))];
  // Two bills for the same challan / order line must take turns: each one's total is only right if it sees the other's committed lines.
  // Without this, both read "nothing billed yet" at the same moment and both pass. Locked in id order (challan lines, then order lines)
  // so two bills that share lines cannot wait on each other; the lock is held to the end of the transaction.
  if (clIds.length) await tx.select({ id: S.purchaseChallanLine.id }).from(S.purchaseChallanLine).where(inArray(S.purchaseChallanLine.id, clIds)).orderBy(asc(S.purchaseChallanLine.id)).for("update");
  if (olIds.length) await tx.select({ id: S.purchaseOrderLine.id }).from(S.purchaseOrderLine).where(inArray(S.purchaseOrderLine.id, olIds)).orderBy(asc(S.purchaseOrderLine.id)).for("update");
  const [cls, ols, clBilled, olBilled] = await Promise.all([
    clIds.length ? tx.select().from(S.purchaseChallanLine).where(inArray(S.purchaseChallanLine.id, clIds)) : [],
    olIds.length ? tx.select().from(S.purchaseOrderLine).where(inArray(S.purchaseOrderLine.id, olIds)) : [],
    billedByChallanLine(tx, clIds, billId), billedByOrderLine(tx, olIds, billId),
  ]);
  const sumBy = (key: "challanLineId" | "purchaseOrderLineId") => {
    const m = new Map<number, Micro>();
    for (const l of lines) if (l[key]) m.set(l[key]!, (m.get(l[key]!) ?? ZERO) + l.qty);
    return m;
  };
  for (const [id, q] of sumBy("challanLineId")) {
    const cl = cls.find((x) => x.id === id)!, limit = withTolerance(toMicro(cl.qty), tol), used = clBilled.get(id) ?? ZERO;
    if (used + q > limit) throw new HttpError(409, `Challan line ${cl.lineNumber}: billing ${fmt(q)} would exceed the ${fmt(toMicro(cl.qty))} received (already billed ${fmt(used)}). Pending: ${fmt(pending(limit, used))}.`, "lines");
  }
  for (const [id, q] of sumBy("purchaseOrderLineId")) {
    const ol = ols.find((x) => x.id === id)!, limit = withTolerance(toMicro(ol.qty), tol), used = olBilled.get(id) ?? ZERO;
    if (used + q > limit) throw new HttpError(409, `Order line ${ol.lineNumber}: billing ${fmt(q)} would exceed the ${fmt(toMicro(ol.qty))} ordered (already billed ${fmt(used)}). Pending: ${fmt(pending(limit, used))}.`, "lines");
  }
}

// landedAmount = basic + the signed net of every allocation that STANDS on the line, landedRate = landedAmount / qty.
// An allocation stands when its bill is posted (or it is the line's own draft bill) and that bill has not been reversed.
export async function recomputeLanded(tx: Tx, lineIds: number[]) {
  if (!lineIds.length) return;
  const lines = await tx.select().from(S.purchaseBillLine).where(inArray(S.purchaseBillLine.id, lineIds));
  const rows = (await tx.execute(sql`
    select a."documentLineId" as id,
           sum(case when t.nature = 'ADDITIVE' then a."allocatedAmount" else -a."allocatedAmount" end)::text as amt
      from "PurchaseDocumentTermAllocation" a
      join "PurchaseDocumentTerm" t on t.id = a."documentTermId" and t."documentType" = 'PURCHASE_BILL'
      join "PurchaseBill" b on b.id = t."documentId"
      join "PurchaseBillLine" l on l.id = a."documentLineId"
     where a."documentLineId" in (${idList(lineIds)})
       and (b."isPosted" or l."purchaseBillId" = b.id)
       and not exists (select 1 from "PurchaseBill" r where r."reversalOfId" = b.id and r."isPosted")
     group by 1`)) as any[];
  const alloc = new Map(rows.map((r) => [Number(r.id), toMicro(r.amt)]));
  const assessmentRows = (await tx.execute(sql`
    select a."purchaseBillLineId" as id, sum(a."allocatedAmount")::text as amt
      from "PurchaseImportAssessmentAllocation" a
      join "PurchaseImportAssessment" d on d.id = a."assessmentId"
     where a."purchaseBillLineId" in (${idList(lineIds)})
       and d."isPosted" and d."reversedAt" is null
     group by 1`)) as any[];
  const assessmentAllocation = new Map(assessmentRows.map((r) => [Number(r.id), toMicro(r.amt)]));
  const sourceCostByLine = new Map<number, Micro>();
  for (const billId of new Set(lines.map((line) => line.purchaseBillId))) {
    const [bill] = await tx.select({ purchaseType: S.purchaseBill.purchaseType, mainBillId: S.purchaseBill.mainBillId }).from(S.purchaseBill).where(eq(S.purchaseBill.id, billId));
    if (!bill?.purchaseType.startsWith("GOODS_PURCHASE_") || bill.mainBillId) continue;
    const basis = await importCostBasis(tx, billId);
    for (const line of basis.lines) sourceCostByLine.set(line.id, (sourceCostByLine.get(line.id) ?? ZERO) + line.sourceCost);
  }
  for (const l of lines) {
    const termAllocation = alloc.get(l.id) ?? ZERO;
    const assessmentCost = assessmentAllocation.get(l.id) ?? ZERO;
    const x = landed({ basicAmount: toMicro(l.basicAmount), qty: toMicro(l.qty), allocated: termAllocation + (sourceCostByLine.get(l.id) ?? ZERO) + assessmentCost });
    await tx.update(S.purchaseBillLine).set({ allocatedTermAmount: fmt(termAllocation, 2), landedAmount: fmt(x.landedAmount, 2), landedRate: fmt(x.landedRate) }).where(eq(S.purchaseBillLine.id, l.id));
  }
}

async function recalcBill(tx: Tx, billId: number, mainBillId: number | null) {
  const t = await recalcTerms(tx, "PURCHASE_BILL", billId);
  // Deductions bigger than the items and charges would store a negative bill; refuse it while drafting, not only at posting.
  if (t.total < ZERO) throw new HttpError(400, `The bill total would be ${fmt(t.total, 2)}: the deductions are more than the items and charges. Check the discount terms.`, "terms");
  await tx.update(S.purchaseBill).set({ basicAmount: fmt(t.itemTotal, 2), termAmount: fmt(t.termNet, 2), totalAmount: fmt(t.total, 2), updatedAt: new Date() }).where(eq(S.purchaseBill.id, billId));
  const own = await tx.select({ id: S.purchaseBillLine.id }).from(S.purchaseBillLine).where(eq(S.purchaseBillLine.purchaseBillId, billId));
  await recomputeLanded(tx, own.map((l) => l.id));
  return t;
}

// The widths of the text columns. A longer value is refused here with the field named, instead of reaching the database as a "value too long" 500.
const IMPORT_TEXT_LIMITS: Record<string, [string, number]> = {
  customsDeclarationNo: ["Customs declaration no.", 30], customsOffice: ["Customs office", 100], countryOfOrigin: ["Country of origin", 50],
  lcNo: ["LC no.", 30], lcBankName: ["LC bank", 100], blAwbNo: ["BL / AWB no.", 30], transporterName: ["Transporter", 100],
  vehicleNo: ["Vehicle no.", 30], lrNo: ["LR no.", 30], importPermitNo: ["Import permit no.", 30],
};
const VENDOR_INVOICE_NO_MAX = 30;

// A bill that still counts: not itself a reversal, and not undone by a posted reversal.
const liveBill = (alias: string) => sql.raw(`${alias}."reversalOfId" is null and not exists (select 1 from "PurchaseBill" r where r."reversalOfId" = ${alias}.id and r."isPosted")`);

// The same supplier (ledger and sub-ledger) cannot have one external reference on two live bills. A reversed bill frees its number, and the lock
// keeps two people saving the same reference at once from both passing.
export async function assertVendorReferenceFree(tx: Tx, h: { companyId: number; vendorGLId: number; subLedgerId: number | null; reference: string; excludeId: number | null; label?: string; field?: string }) {
  const reference = h.reference.trim();
  const label = h.label ?? "Vendor invoice";
  const field = h.field ?? "vendorInvoiceNo";
  if (reference.length > VENDOR_INVOICE_NO_MAX) throw new HttpError(400, `${label} no. can be at most ${VENDOR_INVOICE_NO_MAX} characters.`, field);
  const key = reference.toLowerCase();
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`PurchaseBillVendorInvoice:${h.companyId}:${h.vendorGLId}:${key}`}))`);
  const dup = (await tx.execute(sql`
    select b."invoiceNumber" from "PurchaseBill" b
     where b."companyId" = ${h.companyId} and b."vendorGLId" = ${h.vendorGLId} and b."subLedgerId" is not distinct from ${h.subLedgerId}::int
       and lower(b."vendorInvoiceNo") = ${key} and b.id <> ${h.excludeId ?? 0} and ${liveBill("b")}
     limit 1`)) as any[];
  if (dup[0]) throw new HttpError(409, `${label} ${reference} is already entered for this vendor, on bill ${dup[0].invoiceNumber}. Reverse that bill first if it was wrong.`, field);
}

// One customs declaration (Pragyapan Patra) belongs to one live bill of the company, otherwise its import VAT could be claimed twice.
async function assertCustomsDeclarationFree(tx: Tx, h: { companyId: number; declarationNo: string; excludeId: number | null }) {
  const key = h.declarationNo.toLowerCase();
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`PurchaseBillCustoms:${h.companyId}:${key}`}))`);
  const dup = (await tx.execute(sql`
    select b."invoiceNumber" from "PurchaseBillImportDetail" d join "PurchaseBill" b on b.id = d."purchaseBillId"
     where b."companyId" = ${h.companyId} and lower(d."customsDeclarationNo") = ${key} and b.id <> ${h.excludeId ?? 0} and ${liveBill("b")}
     limit 1`)) as any[];
  if (dup[0]) throw new HttpError(409, `Customs declaration ${h.declarationNo} is already on bill ${dup[0].invoiceNumber}. One declaration belongs to one bill; reverse that bill first if it was wrong.`, "importDetail");
}

export function savePurchaseBill(input: PurchaseBillInput, actor: Actor, opts: Opts & QtyOpts & LockOpts = {}) {
  return inActorTx(actor, opts.tx, async (tx) => {
    const invoiceDate = parseDate(input.invoiceDate, "invoiceDate");
    const invoiceType = input.invoiceType ?? "LOCAL";
    const dueDays = input.dueDays ?? 0;
    if (!Number.isInteger(dueDays) || dueDays < 0) throw new HttpError(400, "Due days must be a whole number, 0 or more.", "dueDays");
    if (invoiceType === "LOCAL" && input.importDetail) throw new HttpError(400, "Import details belong on an IMPORT invoice.", "importDetail");

    let existing: Awaited<ReturnType<typeof lockBill>> | null = null;
    if (input.id) {
      existing = await lockBill(tx, input.id);
      if (existing.companyId !== input.companyId || existing.branchId !== input.branchId) throw new HttpError(400, "A bill cannot be moved to another company or branch.");
      if (existing.isPosted) throw new HttpError(409, "A posted bill cannot be edited. Reverse it and enter a correct one.");
      if ((existing.mainBillId ?? null) !== (input.mainBillId ?? null)) throw new HttpError(400, "A bill cannot change between main and additional.");
    }
    // The new date and, for an edit, the old one: moving a bill into or out of a locked period is a change to it.
    await guardPeriod(tx, input.companyId, [invoiceDate, existing?.invoiceDate], opts.lockOverride, "invoiceDate");

    await assertBranch(tx, input.companyId, input.branchId);
    await assertVendorLedger(tx, input.companyId, input.vendorGLId, input.subLedgerId);
    // Entry Control (company settings): mandatory features, and due days beyond what the vendor allows
    await assertMandatory(tx, input.companyId, "PURCHASE_BILL", { vendorInvoiceNo: input.vendorInvoiceNo, vendorInvoiceDate: input.vendorInvoiceDate, agent: input.agentId, remarks: input.remarks }, { agent: "agentId" });
    {
      const [vd] = await tx.select({ days: S.vendorDetail.paymentTermDays }).from(S.party).innerJoin(S.vendorDetail, eq(S.vendorDetail.partyId, S.party.id)).where(eq(S.party.generalLedgerId, input.vendorGLId));
      if (vd?.days != null && dueDays > vd.days) {
        const rule = (await entryControlsOf(tx, input.companyId)).PURCHASE_BILL.creditDays.rule;
        ruleOutcome(rule, opts.acknowledge, `Due days (${dueDays}) are more than this vendor's payment term days (${vd.days}).`, "dueDays");
      }
    }
    const fy = await resolveFiscalYear(tx, input.companyId, invoiceDate, input.fiscalYear ?? null);

    const isAdditional = !!input.mainBillId;
    const importCostForBillId = input.importCostForBillId ?? null;
    const purchaseType = input.purchaseType ?? "GOODS_PURCHASE_OTHERS";
    if (importCostForBillId) {
      if (isAdditional) throw new HttpError(400, "An additional bill cannot also be a service-cost source.", "importCostForBillId");
      if (!purchaseType.startsWith("SERVICE_PURCHASE_")) throw new HttpError(400, "Only a service purchase bill can be linked as an import-cost source.", "importCostForBillId");
      await assertImportCostTarget(tx, input.companyId, input.branchId, importCostForBillId);
    }
    if (isAdditional) {
      // Serialize against reversal/post-state changes on the main bill. Without this row lock a new
      // additional bill could pass the checks while a concurrent transaction reverses its parent.
      const [m] = await tx.select().from(S.purchaseBill).where(and(eq(S.purchaseBill.id, input.mainBillId!), eq(S.purchaseBill.companyId, input.companyId))).for("update");
      if (!m) throw new HttpError(404, "Main bill not found in this company.", "mainBillId");
      if (m.branchId !== input.branchId) throw new HttpError(400, "An additional bill must use the main bill's branch.", "mainBillId");
      if (m.mainBillId) throw new HttpError(400, "An additional bill cannot be added to another additional bill.", "mainBillId");
      if (m.reversalOfId) throw new HttpError(400, "A reversal bill cannot have additional bills.", "mainBillId");
      if (!m.isPosted) throw new HttpError(409, "Post the main bill before adding charges to it.", "mainBillId");
      const [rev] = await tx.select({ id: S.purchaseBill.id }).from(S.purchaseBill).where(and(eq(S.purchaseBill.reversalOfId, m.id), eq(S.purchaseBill.isPosted, true)));
      if (rev) throw new HttpError(409, "The main bill has been reversed.", "mainBillId");
      if (input.lines?.length) throw new HttpError(400, "An additional bill carries charges only; it has no item lines.", "lines");
      if (!input.terms?.length) throw new HttpError(400, "An additional bill needs at least one charge.", "terms");
      if (input.purchaseChallanId || input.purchaseOrderId) throw new HttpError(400, "An additional bill does not close a challan or order; its main bill does.");
    } else if (!input.lines?.length) {
      throw new HttpError(400, "A bill needs at least one line.", "lines");
    }

    // Documents this bill closes.
    if (input.purchaseChallanId) {
      const [c] = await tx.select().from(S.purchaseChallan).where(and(eq(S.purchaseChallan.id, input.purchaseChallanId), eq(S.purchaseChallan.companyId, input.companyId)));
      if (!c) throw new HttpError(404, "Challan not found in this company.", "purchaseChallanId");
      if (!c.isConfirmed) throw new HttpError(409, `Challan ${c.challanNumber} is not confirmed yet; confirm the receipt before billing it.`, "purchaseChallanId");
    }
    if (input.purchaseOrderId) {
      const [o] = await tx.select().from(S.purchaseOrder).where(and(eq(S.purchaseOrder.id, input.purchaseOrderId), eq(S.purchaseOrder.companyId, input.companyId)));
      if (!o) throw new HttpError(404, "Purchase order not found in this company.", "purchaseOrderId");
      if (o.status === "DRAFT" || o.status === "CANCELLED") throw new HttpError(409, `Order ${o.orderNumber} is ${o.status}; it cannot be billed.`, "purchaseOrderId");
    }

    // An IMPORT bill in a foreign currency is typed in it: each line carries a foreignRate and is priced in NPR at the exchange rate.
    const cur = invoiceType === "IMPORT" ? String(input.importDetail?.currencyCode ?? "").trim().toUpperCase() : "";
    let xr: bigint | null = null;
    if (cur && cur !== "NPR") {
      if (!/^[A-Z]{3}$/.test(cur)) throw new HttpError(400, "Currency must be a 3-letter code such as USD.", "importDetail");
      xr = toMicro(input.importDetail?.exchangeRate ?? 0);
      if (xr <= ZERO) throw new HttpError(400, "Enter the exchange rate (NPR per 1 unit of the foreign currency) when a foreign currency is given.", "importDetail");
    }
    const lineInputs = (input.lines ?? []).map((l, i) => {
      if (xr === null) return { ...l, foreignRate: null as bigint | null };
      const fr = l.foreignRate === null || l.foreignRate === undefined || String(l.foreignRate).trim() === "" ? null : toMicro(l.foreignRate);
      if (fr === null || fr < ZERO) throw new HttpError(400, `Line ${i + 1}: enter the rate in ${cur}.`, "lines");
      return { ...l, foreignRate: fr, rate: fmt(mul(fr, xr)) };
    });
    const billControls = (await entryControlsOf(tx, input.companyId)).PURCHASE_BILL;
    const amountEditable = billControls.lineBasicAmount.show && billControls.lineBasicAmount.edit;
    const hasManualAmount = input.lines.some((l) => l.basicAmount !== null && l.basicAmount !== undefined && String(l.basicAmount).trim() !== "");
    if (hasManualAmount && !amountEditable) throw new HttpError(409, "Basic amount is read-only in Entry Control. Enable Edit for the Basic amount column to enter it directly.", "lines");
    const lines = await resolveLines(tx, input.companyId, lineInputs, { allowZeroQty: false, allowManualBasicAmount: amountEditable });
    assertBasicAmountVariance(lines, billControls.lineAmountVariance, opts.acknowledge);
    let foreignTotal = ZERO;
    const foreignAmounts = lines.map((l, i) => {
      const fr = lineInputs[i].foreignRate;
      if (fr === null) return null;
      const typed = lineInputs[i].foreignAmount;
      if (typed !== null && typed !== undefined && String(typed).trim() !== "") {
        assertDecimalPlaces(typed, 2, `Line ${i + 1}: foreign amount can have at most 2 decimal places.`, "lines");
        const a = toMicro(typed);
        if (a < ZERO) throw new HttpError(400, `Line ${i + 1}: foreign amount cannot be negative.`, "lines");
        foreignTotal += a;
        return roundTo(a, 2);
      }
      const a = roundTo(mul(l.qty, fr), 2);
      foreignTotal += a;
      return a;
    });
    if (!isAdditional) assertLinesMatchPurchaseType(purchaseType, lines);
    const linkedInputs = (input.lines ?? []).map((line, index) => ({ line, index })).filter(({ line }) => String(line.productId ?? "").trim() !== "");
    for (const { line, index } of linkedInputs) {
      if (input.purchaseChallanId && !line.challanLineId) {
        throw new HttpError(409, `Line ${index + 1} must be linked to a line on the selected challan. Clear the challan link to enter a direct bill line.`, "lines");
      }
      if (input.purchaseOrderId && !line.purchaseOrderLineId) {
        throw new HttpError(409, `Line ${index + 1} must be linked to a line on the selected purchase order. Clear the order link to enter a direct bill line.`, "lines");
      }
    }
    await checkBillQuantities(tx, existing?.id ?? 0, lines.map((l, i) => ({ lineNumber: l.lineNumber, qty: l.qty, challanLineId: input.lines[i].challanLineId ?? null, purchaseOrderLineId: input.lines[i].purchaseOrderLineId ?? null })), opts.tolerancePercent);

    // A draft moved into another fiscal year starts that year's numbering; the old number belongs to the old year's sequence.
    const keepsNumber = !!existing && existing.fiscalYear === fy.code;
    const numbered = await numberForSave(tx, { companyId: input.companyId, userId: actor.userId, documentType: "PURCHASE_BILL", seriesId: input.numberSeriesId, typed: input.invoiceNumber, branchId: input.branchId, fiscalYear: fy.code, existing: keepsNumber ? { number: existing!.invoiceNumber, numberSeriesId: existing!.numberSeriesId } : null });
    const invoiceNumber = numbered.number;
    const dueDate = input.dueDate ? parseDate(input.dueDate, "dueDate") : addDays(invoiceDate, dueDays);
    assertDateOrder(invoiceDate, dueDate, "Due date cannot be before the invoice date.", "dueDate");
    const vendorInvoiceNo = input.vendorInvoiceNo?.trim() || null;
    if (vendorInvoiceNo) {
      if (vendorInvoiceNo.length > VENDOR_INVOICE_NO_MAX) throw new HttpError(400, `Vendor invoice no. can be at most ${VENDOR_INVOICE_NO_MAX} characters.`, "vendorInvoiceNo");
      await assertVendorReferenceFree(tx, { companyId: input.companyId, vendorGLId: input.vendorGLId, subLedgerId: input.subLedgerId ?? null, reference: vendorInvoiceNo, excludeId: existing?.id ?? null });
    }
    // Import details are cleaned and checked before anything is written.
    const importText: Record<string, string | null> = {};
    if (input.importDetail && invoiceType === "IMPORT") {
      for (const [key, [label, max]] of Object.entries(IMPORT_TEXT_LIMITS)) {
        const v = (input.importDetail as any)[key];
        const text = v === undefined || v === null ? "" : String(v).trim();
        if (text.length > max) throw new HttpError(400, `${label} can be at most ${max} characters.`, "importDetail");
        importText[key] = text || null;
      }
    }
    const header = {
      companyId: input.companyId, branchId: input.branchId, invoiceNumber, numberSeriesId: numbered.seriesId, invoiceDate, fiscalYear: fy.code, invoiceType,
      purchaseType, vendorGLId: input.vendorGLId, subLedgerId: input.subLedgerId ?? null, agentId: input.agentId ?? null,
      vendorInvoiceNo, vendorInvoiceDate: optDate(input.vendorInvoiceDate, "vendorInvoiceDate"),
      purchaseChallanId: input.purchaseChallanId ?? null, purchaseOrderId: input.purchaseOrderId ?? null, mainBillId: input.mainBillId ?? null,
      importCostForBillId, importCostAllocationBasis: input.importCostAllocationBasis ?? "VALUE", importCostTreatment: input.importCostTreatment ?? "CIF",
      dueDays, dueDate, remarks: input.remarks ?? null, tdsApplicable: !!input.tdsApplicable, updatedAt: new Date(),
    };

    let id: number;
    if (existing) {
      id = existing.id;
      await tx.delete(S.purchaseDocumentTerm).where(and(eq(S.purchaseDocumentTerm.documentType, "PURCHASE_BILL"), eq(S.purchaseDocumentTerm.documentId, id)));
      await tx.delete(S.purchaseBillImportDetail).where(eq(S.purchaseBillImportDetail.purchaseBillId, id));
      await tx.delete(S.purchaseBillLine).where(eq(S.purchaseBillLine.purchaseBillId, id));
      await tx.update(S.purchaseBill).set(header).where(eq(S.purchaseBill.id, id));
    } else {
      [{ id }] = await tx.insert(S.purchaseBill).values({ ...header, createdBy: actor.userId }).returning({ id: S.purchaseBill.id });
    }

    const lineIdByNumber = new Map<number, number>();
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i], src = input.lines[i];
      const manufactureDate = optDate(src.manufactureDate, "manufactureDate");
      const expiryDate = optDate(src.expiryDate, "expiryDate");
      assertDateOrder(manufactureDate, expiryDate, `Line ${l.lineNumber}: expiry date cannot be before the manufacture date.`, "expiryDate");
      const [row] = await tx.insert(S.purchaseBillLine).values({
        purchaseBillId: id, lineNumber: l.lineNumber, productId: l.productId,
        challanLineId: src.challanLineId ?? null, purchaseOrderLineId: src.purchaseOrderLineId ?? null,
        altQty: l.altQty === null ? null : fmt(l.altQty), altUnitId: l.altUnitId, qty: fmt(l.qty), unitId: l.unitId, rate: fmt(l.rate), basicAmount: fmt(l.basicAmount, 2),
        foreignRate: lineInputs[i].foreignRate === null ? null : fmt(lineInputs[i].foreignRate!), foreignAmount: foreignAmounts[i] === null ? null : fmt(foreignAmounts[i]!),
        locationId: src.locationId ?? null, batchNo: src.batchNo?.trim() || null,
        manufactureDate, expiryDate,
      }).returning({ id: S.purchaseBillLine.id });
      lineIdByNumber.set(l.lineNumber, row.id);
    }

    if (input.importDetail && invoiceType === "IMPORT") {
      const d = input.importDetail;
      const currencyCode = d.currencyCode ? String(d.currencyCode).trim().toUpperCase() : null;
      const exchangeRate = d.exchangeRate === undefined || d.exchangeRate === null || d.exchangeRate === "" ? null : String(d.exchangeRate);
      const foreignInvoiceAmount = xr !== null ? fmt(foreignTotal) : d.foreignInvoiceAmount === undefined || d.foreignInvoiceAmount === null || d.foreignInvoiceAmount === "" ? null : String(d.foreignInvoiceAmount);
      if (currencyCode && !/^[A-Z]{3}$/.test(currencyCode)) throw new HttpError(400, "Currency must be a 3-letter code such as USD.", "importDetail");
      if (currencyCode && (exchangeRate === null || !(Number(exchangeRate) > 0))) throw new HttpError(400, "Enter the exchange rate (NPR per 1 unit of the foreign currency) when a foreign currency is given.", "importDetail");
      if (!currencyCode && (exchangeRate !== null || foreignInvoiceAmount !== null)) throw new HttpError(400, "Enter the currency code for the exchange rate and foreign amount.", "importDetail");
      if (foreignInvoiceAmount !== null && !(Number(foreignInvoiceAmount) >= 0)) throw new HttpError(400, "The foreign invoice amount cannot be negative.", "importDetail");
      // after the format checks above, so a malformed detail is a 400 whatever else is on the bill
      if (importText.customsDeclarationNo) await assertCustomsDeclarationFree(tx, { companyId: input.companyId, declarationNo: importText.customsDeclarationNo, excludeId: id });
      await tx.insert(S.purchaseBillImportDetail).values({
        purchaseBillId: id, customsDeclarationNo: importText.customsDeclarationNo, customsDeclarationDate: optDate(d.customsDeclarationDate, "customsDeclarationDate"),
        customsOffice: importText.customsOffice, countryOfOrigin: importText.countryOfOrigin, lcNo: importText.lcNo, lcDate: optDate(d.lcDate, "lcDate"), lcBankName: importText.lcBankName,
        transportMode: d.transportMode ?? null, blAwbNo: importText.blAwbNo, blAwbDate: optDate(d.blAwbDate, "blAwbDate"), transporterName: importText.transporterName,
        vehicleNo: importText.vehicleNo, lrNo: importText.lrNo, lrDate: optDate(d.lrDate, "lrDate"), importPermitNo: importText.importPermitNo, importPermitDate: optDate(d.importPermitDate, "importPermitDate"),
        currencyCode, exchangeRate, foreignInvoiceAmount,
      });
    }

    await saveTerms(tx, { companyId: input.companyId, docType: "PURCHASE_BILL", docId: id, isAdditionalBill: isAdditional }, input.terms ?? [], lineIdByNumber);
    const t = await recalcBill(tx, id, input.mainBillId ?? null);
    return { id, invoiceNumber, fiscalYear: fy.code, basicAmount: fmt(t.itemTotal, 2), termAmount: fmt(t.termNet, 2), totalAmount: fmt(t.total, 2), dueDate };
  });
}

export type JvRow = { generalLedgerId: number; debit: Micro; credit: Micro; narration: string; agentId?: number | null };

// Same ledger on the same side is one row.
export function mergeRows(rows: JvRow[]): JvRow[] {
  const out = new Map<string, JvRow>();
  for (const r of rows) {
    const k = `${r.generalLedgerId}:${r.debit > ZERO ? "D" : "C"}`;
    const e = out.get(k);
    if (e) { e.debit += r.debit; e.credit += r.credit; } else out.set(k, { ...r });
  }
  return [...out.values()].filter((r) => r.debit !== ZERO || r.credit !== ZERO);
}

export async function purchaseLedgerOf(tx: Tx, l: { productId: number }, p: { code: string; type: string }): Promise<number> {
  let gl: number | null | undefined;
  if (p.type === "STOCK") gl = (await tx.select({ g: S.stockDetail.purchaseGLId }).from(S.stockDetail).where(eq(S.stockDetail.productId, l.productId)))[0]?.g;
  else if (p.type === "NON_STOCK") gl = (await tx.select({ g: S.nonStockDetail.purchaseGLId }).from(S.nonStockDetail).where(eq(S.nonStockDetail.productId, l.productId)))[0]?.g;
  else if (p.type === "SERVICE") gl = (await tx.select({ g: S.serviceDetail.purchaseGLId }).from(S.serviceDetail).where(eq(S.serviceDetail.productId, l.productId)))[0]?.g;
  else if (p.type === "FIXED_ASSET") gl = (await tx.select({ g: S.fixedAssetDetail.assetGLId }).from(S.fixedAssetDetail).where(eq(S.fixedAssetDetail.productId, l.productId)))[0]?.g;
  if (!gl) throw new HttpError(409, `Product ${p.code} has no purchase ledger set up, so it cannot be posted.`);
  return gl;
}

// What a bill's header says that is odd but not wrong. The bill still posts; the person is told (the screen shows these after posting).
export function billWarnings(b: { invoiceDate: Date; vendorInvoiceNo: string | null; vendorInvoiceDate: Date | null }, fy: { code: string; startDate: Date; endDate: Date }): string[] {
  const out: string[] = [];
  const day = (d: Date) => d.toISOString().slice(0, 10);
  if (b.vendorInvoiceNo && !b.vendorInvoiceDate) out.push(`Vendor invoice ${b.vendorInvoiceNo} has no date; the VAT purchase book needs it.`);
  if (b.vendorInvoiceDate) {
    if (b.vendorInvoiceDate.getTime() > b.invoiceDate.getTime()) out.push(`The vendor invoice is dated ${day(b.vendorInvoiceDate)}, after the bill date ${day(b.invoiceDate)}.`);
    if (b.vendorInvoiceDate.getTime() < fy.startDate.getTime() || b.vendorInvoiceDate.getTime() > fy.endDate.getTime()) out.push(`The vendor invoice date ${day(b.vendorInvoiceDate)} is outside fiscal year ${fy.code} (${day(fy.startDate)} to ${day(fy.endDate)}).`);
  }
  return out;
}

// LANDED COST GUARD. The same charge must not be capitalised twice on one goods bill: once as a distributing term on the bill (or on an additional bill)
// and again as a charge in a cost assessment. Returns the term ids a goods bill already carries through its own terms / additional bills that still stand.
export async function billTermCapitalisations(tx: Tx, goodsBillId: number): Promise<Map<number, string>> {
  const rows = (await tx.execute(sql`
    select distinct t."termId" as "termId", b."invoiceNumber" as number
      from "PurchaseDocumentTerm" t
      join "PurchaseBill" b on b.id = t."documentId" and t."documentType" = 'PURCHASE_BILL'
     where (b.id = ${goodsBillId} or b."mainBillId" = ${goodsBillId})
       and b."isPosted" and t."distributeToLines" and t."documentLineId" is null and t."finalAmount" <> 0
       and not exists (select 1 from "PurchaseBill" r where r."reversalOfId" = b.id and r."isPosted")`)) as any[];
  return new Map(rows.map((r) => [Number(r.termId), String(r.number)]));
}

export type RevaluationImpact = { lineId: number; lineNumber: number; productId: number; qty: string; addedCost: string; unsoldQty: string; soldQty: string; costOnSoldStock: string };

// Re-values the lines (recomputeLanded) and says how much each one changed and how much of that change falls on goods that have already left.
// Stock is counted in quantity only (not costed lot by lot), so the sold part is an ESTIMATE: what the line took in minus what is still on hand
// for the product in the branch, never more than the line. The ledger is not touched: the figure is for the person to see and act on.
export async function revalueWithImpact(tx: Tx, lineIds: number[]): Promise<RevaluationImpact[]> {
  if (!lineIds.length) return [];
  const read = () => tx.select().from(S.purchaseBillLine).where(inArray(S.purchaseBillLine.id, lineIds)).orderBy(asc(S.purchaseBillLine.id));
  const before = new Map((await read()).map((l) => [l.id, toMicro(l.landedAmount)]));
  await recomputeLanded(tx, lineIds);
  const after = await read();
  const out: RevaluationImpact[] = [];
  for (const l of after) {
    const delta = toMicro(l.landedAmount) - (before.get(l.id) ?? ZERO);
    if (delta === ZERO) continue;
    const [bill] = await tx.select({ branchId: S.purchaseBill.branchId, companyId: S.purchaseBill.companyId }).from(S.purchaseBill).where(eq(S.purchaseBill.id, l.purchaseBillId));
    const [p] = await tx.select({ type: S.product.type }).from(S.product).where(eq(S.product.id, l.productId));
    if (p?.type !== "STOCK") continue;
    const [m] = await tx.select({ qty: sql<string>`coalesce(sum(${S.stockMovement.qty}), 0)` }).from(S.stockMovement)
      .where(and(eq(S.stockMovement.companyId, bill.companyId), eq(S.stockMovement.branchId, bill.branchId), eq(S.stockMovement.productId, l.productId)));
    const qty = toMicro(l.qty);
    let onHand = toMicro(m.qty);
    if (onHand < ZERO) onHand = ZERO;
    const unsold = onHand < qty ? onHand : qty, sold = qty - unsold;
    out.push({ lineId: l.id, lineNumber: l.lineNumber, productId: l.productId, qty: fmt(qty), addedCost: fmt(delta, 2), unsoldQty: fmt(unsold), soldQty: fmt(sold), costOnSoldStock: qty === ZERO ? "0.00" : fmt((delta * sold) / qty, 2) });
  }
  return out;
}

// Costing terms of this bill that fall on fixed asset lines (its own, or the main bill's for an additional bill): per term and per line.
async function capitalisedTerms(tx: Tx, billId: number) {
  const found = (await tx.execute(sql`
    select t.id as "termId", t.nature, l.id as "lineId", l."productId", p.code, a."allocatedAmount"::text as amount
      from "PurchaseDocumentTerm" t
      join "PurchaseDocumentTermAllocation" a on a."documentTermId" = t.id
      join "PurchaseBillLine" l on l.id = a."documentLineId"
      join "Product" p on p.id = l."productId" and p.type = 'FIXED_ASSET'
     where t."documentType" = 'PURCHASE_BILL' and t."documentId" = ${billId}`)) as unknown as { termId: number; nature: string; lineId: number; productId: number; code: string; amount: string }[];
  const byTerm = new Map<number, Micro>(), byLine = new Map<number, { productId: number; code: string; amount: Micro }>();
  for (const r of found) {
    const amount = toMicro(r.amount);
    byTerm.set(Number(r.termId), (byTerm.get(Number(r.termId)) ?? ZERO) + amount);
    const line = byLine.get(Number(r.lineId)) ?? { productId: Number(r.productId), code: r.code, amount: ZERO };
    line.amount += r.nature === "DEDUCTIVE" ? -amount : amount;
    byLine.set(Number(r.lineId), line);
  }
  return { byTerm, byLine };
}

// A service bill (freight, installation) linked to a goods bill: the share of its cost that falls on the goods bill's fixed asset lines goes
// to their Asset GL instead of the service's own ledger. It is shared over the goods lines the same way the landed cost is.
async function serviceAssetShare(tx: Tx, bill: typeof S.purchaseBill.$inferSelect, lines: (typeof S.purchaseBillLine.$inferSelect)[]) {
  const goods = await tx.select({ line: S.purchaseBillLine, code: S.product.code, type: S.product.type }).from(S.purchaseBillLine)
    .innerJoin(S.product, eq(S.product.id, S.purchaseBillLine.productId)).where(eq(S.purchaseBillLine.purchaseBillId, bill.importCostForBillId!)).orderBy(asc(S.purchaseBillLine.lineNumber));
  if (!goods.some((g) => g.type === "FIXED_ASSET")) return null;
  const terms = (await tx.execute(sql`
    select t.id as "termId", t.nature, a."documentLineId" as "lineId", a."allocatedAmount"::text as amount
      from "PurchaseDocumentTerm" t join "PurchaseDocumentTermAllocation" a on a."documentTermId" = t.id
     where t."documentType" = 'PURCHASE_BILL' and t."documentId" = ${bill.id}`)) as unknown as { termId: number; nature: string; amount: string }[];
  const signed = (nature: string, v: Micro) => (nature === "DEDUCTIVE" ? -v : v);
  const cost = lines.reduce((a, l) => a + toMicro(l.basicAmount), ZERO) + terms.reduce((a, t) => a + signed(t.nature, toMicro(t.amount)), ZERO);
  const split = allocate(cost, goods.map((g) => toMicro(bill.importCostAllocationBasis === "QUANTITY" ? g.line.qty : g.line.basicAmount)));
  const assets = goods.flatMap((g, i) => (g.type === "FIXED_ASSET" && split[i] !== ZERO ? [{ line: g.line, code: g.code, amount: split[i] }] : []));
  const total = assets.reduce((a, x) => a + x.amount, ZERO);
  if (total <= ZERO) return null;
  const byTerm = new Map<number, Micro>();
  let fromTerms: Micro = ZERO;
  for (const t of terms) {
    const part = allocate(toMicro(t.amount), [total, cost - total])[0];
    byTerm.set(Number(t.termId), (byTerm.get(Number(t.termId)) ?? ZERO) + part);
    fromTerms += signed(t.nature, part);
  }
  const moved = allocate(total - fromTerms, lines.map((l) => toMicro(l.basicAmount)));
  return { assets, byTerm, byLine: new Map(lines.map((l, i) => [l.id, moved[i]])) };
}

const assetLinesReturned = async (tx: Tx, goodsBillId: number) => ((await tx.execute(sql`
  select 1 from "PurchaseBillLine" rl join "PurchaseBill" rb on rb.id = rl."purchaseBillId" and rb."isPosted" and rb."returnOfBillId" = ${goodsBillId}
    join "Product" p on p.id = rl."productId" and p.type = 'FIXED_ASSET'
   where not exists (select 1 from "PurchaseBill" r where r."reversalOfId" = rb.id and r."isPosted") limit 1`)) as unknown as unknown[]).length > 0;

// A bill whose goods are in the Fixed Asset Register cannot be undone or re-costed underneath it.
export async function assertNotRegistered(tx: Tx, billId: number, what: string) {
  const found = (await tx.execute(sql`select a.code from "FixedAsset" a join "PurchaseBillLine" l on l.id = a."purchaseBillLineId" where l."purchaseBillId" = ${billId} order by a.code limit 6`)) as unknown as { code: string }[];
  if (found.length) throw new HttpError(409, `This bill's assets are in the Fixed Asset Register (${found.slice(0, 5).map((r) => r.code).join(", ")}${found.length > 5 ? ", …" : ""}). Delete them there before you ${what} it.`);
}

// POST: checks everything that could not be checked while drafting, writes the journal voucher, and locks the bill.
export function postPurchaseBill(id: number, actor: Actor, opts: Opts & QtyOpts & LockOpts = {}) {
  return inActorTx(actor, opts.tx, async (tx) => {
    const bill = await lockBill(tx, id);
    if (bill.isPosted) throw new HttpError(409, "Bill is already posted.");
    await guardPeriod(tx, bill.companyId, [bill.invoiceDate], opts.lockOverride);
    const postFy = await resolveFiscalYear(tx, bill.companyId, bill.invoiceDate, bill.fiscalYear);
    if (bill.returnOfBillId) throw new HttpError(409, "A purchase return is posted when it is made; it has no draft.");
    const isAdditional = !!bill.mainBillId;

    if (isAdditional) {
      const [m] = await tx.select().from(S.purchaseBill).where(eq(S.purchaseBill.id, bill.mainBillId!)).for("update");
      const [rev] = await tx.select({ id: S.purchaseBill.id }).from(S.purchaseBill).where(and(eq(S.purchaseBill.reversalOfId, m.id), eq(S.purchaseBill.isPosted, true)));
      if (!m.isPosted || rev) throw new HttpError(409, "The main bill is not posted (or has been reversed).");
      const [assessment] = await tx.select({ id: S.purchaseImportAssessment.id }).from(S.purchaseImportAssessment)
        .where(and(eq(S.purchaseImportAssessment.importBillId, m.id), eq(S.purchaseImportAssessment.isPosted, true), sql`${S.purchaseImportAssessment.reversedAt} IS NULL`)).limit(1);
      if (assessment) throw new HttpError(409, "Reverse the applied import-cost assessment before posting an additional bill against its import goods bill.");
    } else if (bill.purchaseChallanId) {
      const [c] = await tx.select().from(S.purchaseChallan).where(eq(S.purchaseChallan.id, bill.purchaseChallanId));
      if (!c.isConfirmed) throw new HttpError(409, `Challan ${c.challanNumber} is not confirmed.`);
    }
    if (bill.importCostForBillId) await assertImportCostTarget(tx, bill.companyId, bill.branchId, bill.importCostForBillId);
    if (bill.importCostForBillId) {
      const [assessment] = await tx.select({ id: S.purchaseImportAssessment.id }).from(S.purchaseImportAssessment)
        .where(and(eq(S.purchaseImportAssessment.importBillId, bill.importCostForBillId), eq(S.purchaseImportAssessment.isPosted, true), sql`${S.purchaseImportAssessment.reversedAt} IS NULL`)).limit(1);
      if (assessment) throw new HttpError(409, "Reverse the applied import-cost assessment before posting another linked service invoice.");
    }

    await assertVendorLedger(tx, bill.companyId, bill.vendorGLId, bill.subLedgerId, { requireSubWhenFlagged: true });

    if (bill.invoiceType === "IMPORT") {
      const [d] = await tx.select().from(S.purchaseBillImportDetail).where(eq(S.purchaseBillImportDetail.purchaseBillId, id));
      if (!d?.customsDeclarationNo) throw new HttpError(409, "An import invoice needs the customs declaration number before it can be posted.");
    }

    const dbLines = await tx.select().from(S.purchaseBillLine).where(eq(S.purchaseBillLine.purchaseBillId, id)).orderBy(asc(S.purchaseBillLine.lineNumber));
    if (!isAdditional && !dbLines.length) throw new HttpError(409, "A bill without lines cannot be posted.");
    await checkBillQuantities(tx, id, dbLines.map((l) => ({ lineNumber: l.lineNumber, qty: toMicro(l.qty), challanLineId: l.challanLineId, purchaseOrderLineId: l.purchaseOrderLineId })), opts.tolerancePercent);

    // Product tracking: a batch / expiry must come from somewhere. Billing a challan line takes them from the challan.
    for (const l of dbLines) {
      if (l.challanLineId) continue;
      const [sd] = await tx.select({ tracksBatch: S.stockDetail.tracksBatch, tracksExpiry: S.stockDetail.tracksExpiry }).from(S.stockDetail).where(eq(S.stockDetail.productId, l.productId));
      if (sd?.tracksBatch && !l.batchNo) throw new HttpError(409, `Line ${l.lineNumber}: this product is batch-tracked; enter the batch number.`);
      if (sd?.tracksExpiry && !l.expiryDate) throw new HttpError(409, `Line ${l.lineNumber}: this product expires; enter the expiry date.`);
    }

    if (!isAdditional) await assertMandatoryTerms(tx, bill.companyId, "PURCHASE_BILL", id);
    const totals = await recalcBill(tx, id, bill.mainBillId); // price once more: what is posted is what is stored
    if (totals.total <= ZERO) throw new HttpError(409, "The bill total must be greater than zero to post.");

    // --- build the journal voucher ---
    if (bill.mainBillId) await assertNotRegistered(tx, bill.mainBillId, "add charges to");
    const capital = await capitalisedTerms(tx, id);
    if (bill.importCostForBillId) await assertNotRegistered(tx, bill.importCostForBillId, "add charges to");
    // units already sent back would leave their share of the charge on the Asset GL, so such a charge stays on its own ledger
    const afterReturn = !!bill.importCostForBillId && (await assetLinesReturned(tx, bill.importCostForBillId));
    const service = bill.importCostForBillId && !afterReturn ? await serviceAssetShare(tx, bill, dbLines) : null;
    for (const [termId, part] of service?.byTerm ?? []) capital.byTerm.set(termId, (capital.byTerm.get(termId) ?? ZERO) + part);
    const rows: JvRow[] = [];
    const kinds: { lineNumber: number; productType: string }[] = [];
    for (const l of dbLines) {
      const [p] = await tx.select({ code: S.product.code, type: S.product.type }).from(S.product).where(eq(S.product.id, l.productId));
      kinds.push({ lineNumber: l.lineNumber, productType: p.type });
      // a fixed asset carries the charges that are part of its cost
      const amount = toMicro(l.basicAmount) + (capital.byLine.get(l.id)?.amount ?? ZERO) - (service?.byLine.get(l.id) ?? ZERO);
      capital.byLine.delete(l.id);
      if (amount < ZERO) throw new HttpError(409, `Line ${l.lineNumber}: the discounts are more than the cost of the asset.`, "terms");
      if (amount !== ZERO) rows.push({ generalLedgerId: await purchaseLedgerOf(tx, l, p), debit: amount, credit: ZERO, narration: `Purchase ${bill.invoiceNumber}` });
    }
    assertLinesMatchPurchaseType(bill.purchaseType, kinds); // a draft saved before this rule existed is caught here, before anything is posted
    // an additional bill's charges on the main bill's fixed assets
    for (const x of capital.byLine.values()) rows.push({ generalLedgerId: await purchaseLedgerOf(tx, x, { code: x.code, type: "FIXED_ASSET" }), debit: x.amount > ZERO ? x.amount : ZERO, credit: x.amount < ZERO ? -x.amount : ZERO, narration: `Charges on asset ${bill.invoiceNumber}` });
    for (const x of service?.assets ?? []) rows.push({ generalLedgerId: await purchaseLedgerOf(tx, x.line, { code: x.code, type: "FIXED_ASSET" }), debit: x.amount, credit: ZERO, narration: `Charges on asset ${bill.invoiceNumber}` });
    const terms = await tx.select({ t: S.purchaseDocumentTerm, name: S.purchaseTerm.name, code: S.purchaseTerm.code, masterGL: S.purchaseTerm.generalLedgerId })
      .from(S.purchaseDocumentTerm).innerJoin(S.purchaseTerm, eq(S.purchaseTerm.id, S.purchaseDocumentTerm.termId))
      .where(and(eq(S.purchaseDocumentTerm.documentType, "PURCHASE_BILL"), eq(S.purchaseDocumentTerm.documentId, id)))
      .orderBy(asc(S.purchaseDocumentTerm.sequence), asc(S.purchaseDocumentTerm.id)); // a stable, readable voucher
    for (const { t, name, code, masterGL } of terms) {
      const capitalised = capital.byTerm.get(t.id) ?? ZERO;
      await tx.update(S.purchaseDocumentTerm).set({ capitalisedAmount: fmt(capitalised, 2) }).where(eq(S.purchaseDocumentTerm.id, t.id));
      const amount = toMicro(t.finalAmount) - capitalised; // the rest stays on the term's own ledger
      if (amount === ZERO) continue;
      // The term's ledger as it is NOW: a draft saved before the master was corrected must not post to the old ledger. (Bills already posted follow a master change
      // when it is saved: see propagateTermLedger.)
      const gl = masterGL ?? t.generalLedgerId;
      if (!gl) throw new HttpError(409, `Term ${code} (${name}) has no ledger, so it cannot be posted.`);
      if (t.generalLedgerId !== gl) await tx.update(S.purchaseDocumentTerm).set({ generalLedgerId: gl }).where(eq(S.purchaseDocumentTerm.id, t.id));
      rows.push(t.nature === "ADDITIVE" ? { generalLedgerId: gl, debit: amount, credit: ZERO, narration: `${name} ${bill.invoiceNumber}` } : { generalLedgerId: gl, debit: ZERO, credit: amount, narration: `${name} ${bill.invoiceNumber}` });
    }
    rows.push({ generalLedgerId: bill.vendorGLId, debit: ZERO, credit: totals.total, narration: `Bill ${bill.invoiceNumber}${bill.vendorInvoiceNo ? ` / vendor invoice ${bill.vendorInvoiceNo}` : ""}`, agentId: bill.agentId });
    const jv = mergeRows(rows);
    await assertGlEntryAllowed(tx, bill.companyId, jv.map((row) => row.generalLedgerId), "PURCHASE_BILL");
    const dr = jv.reduce((a, r) => a + r.debit, ZERO), cr = jv.reduce((a, r) => a + r.credit, ZERO);
    if (dr !== cr) throw new HttpError(500, `Journal does not balance (Dr ${fmt(dr, 2)} / Cr ${fmt(cr, 2)}). Nothing was posted.`);

    const jvId = await writeVoucher(tx, { companyId: bill.companyId, branchId: bill.branchId, voucherNumber: voucherNumberFor(bill), voucherDate: bill.invoiceDate, fiscalYear: bill.fiscalYear, remarks: `Purchase bill ${bill.invoiceNumber}`, reversalOfId: null }, jv, actor);
    await tx.update(S.purchaseBill).set({ isPosted: true, costIncludesTerms: true,
      assetCapital: service ? { lines: Object.fromEntries([...service.byLine].map(([k, v]) => [k, fmt(v, 2)])), goods: Object.fromEntries(service.assets.map((x) => [x.line.id, fmt(x.amount, 2)])) } : null,
      postedAt: new Date(), postedBy: actor.userId, journalVoucherId: jvId, updatedAt: new Date() }).where(eq(S.purchaseBill.id, id));

    // A bill is also the receipt for lines no challan received (a challan-linked line came into stock when the challan was confirmed).
    if (!isAdditional && !bill.importCostForBillId) await recordMovements(tx, { companyId: bill.companyId, branchId: bill.branchId, date: bill.invoiceDate, source: "PURCHASE_BILL", sourceId: id, direction: "IN" }, dbLines.filter((l) => !l.challanLineId));

    // Now that this bill stands, re-value the lines it allocates to (its own, or the main bill's).
    const targets = isAdditional ? await tx.select({ id: S.purchaseBillLine.id }).from(S.purchaseBillLine).where(eq(S.purchaseBillLine.purchaseBillId, bill.mainBillId!)) : dbLines;
    const revaluation = isAdditional ? await revalueWithImpact(tx, targets.map((l) => l.id)) : (await recomputeLanded(tx, targets.map((l) => l.id)), [] as RevaluationImpact[]);
    if (bill.importCostForBillId) {
      const sourceTargets = await tx.select({ id: S.purchaseBillLine.id }).from(S.purchaseBillLine).where(eq(S.purchaseBillLine.purchaseBillId, bill.importCostForBillId));
      revaluation.push(...(await revalueWithImpact(tx, sourceTargets.map((line) => line.id))));
    }
    const warnings = billWarnings(bill, postFy);
    if (afterReturn) warnings.push("The goods bill has returned assets, so this charge stays on its own ledger. Move the share that belongs to the remaining assets by journal voucher.");
    for (const r of revaluation) if (toMicro(r.soldQty) > ZERO) warnings.push(`Line ${r.lineNumber} of the goods bill: ${r.addedCost} of added cost, about ${r.costOnSoldStock} of it on ${r.soldQty} already sold. Stock value is raised by the full amount; consider moving the sold share to cost of goods sold.`);
    return { id, isPosted: true as const, journalVoucherId: jvId, voucherNumber: voucherNumberFor(bill), totalAmount: fmt(totals.total, 2), debit: fmt(dr, 2), credit: fmt(cr, 2), warnings, revaluation };
  });
}

// Delete is for a draft only; a posted bill is undone by reversing it. Lines, import detail, terms and allocations go with it.
export function deletePurchaseBill(id: number, actor: Actor, opts: Opts & LockOpts = {}) {
  return inActorTx(actor, opts.tx, async (tx) => {
    const b = await lockBill(tx, id);
    if (b.isPosted) throw new HttpError(409, "A posted bill cannot be deleted. Reverse it instead.");
    await guardPeriod(tx, b.companyId, [b.invoiceDate], opts.lockOverride);
    await tx.delete(S.purchaseBill).where(eq(S.purchaseBill.id, id));
    return { id, deleted: true as const };
  });
}

const voucherNumberFor = (b: { id: number; invoiceNumber: string; fiscalYear: string }) => {
  const n = `PB-${b.fiscalYear}-${b.invoiceNumber}`;
  return n.length <= 30 ? n : `PB-${b.id}`;
};

export async function writeVoucher(tx: Tx, h: { companyId: number; branchId: number; voucherNumber: string; voucherDate: Date; fiscalYear: string; remarks: string; reversalOfId: number | null }, rows: JvRow[], actor: Actor) {
  const [v] = await tx.insert(S.journalVoucher).values({ ...h, isPosted: true, postedAt: new Date(), postedBy: actor.userId, createdBy: actor.userId }).returning({ id: S.journalVoucher.id });
  await withInitialPostedChildInsert(tx, "JournalVoucherLine", v.id, async () => {
    let n = 1;
    for (const r of rows) {
      await tx.insert(S.journalVoucherLine).values({ journalVoucherId: v.id, lineNumber: n++, generalLedgerId: r.generalLedgerId, debit: fmt(r.debit, 2), credit: fmt(r.credit, 2), narration: r.narration, agentId: r.agentId ?? null });
    }
  });
  return v.id;
}

// REVERSE a posted bill: a reversal bill (copy, no links, so quantities free up) plus a voucher with Dr and Cr swapped.
// The original is never edited. An additional bill's reversal also takes its charges back off the main bill's landed cost.
export function reversePurchaseBill(id: number, actor: Actor, opts: Opts & LockOpts & { date?: string | Date; reason?: string } = {}) {
  return inActorTx({ ...actor, reason: opts.reason }, opts.tx, async (tx) => {
    const orig = await lockBill(tx, id);
    if (!orig.isPosted) throw new HttpError(409, "Only a posted bill can be reversed. Edit or delete a draft instead.");
    if (orig.reversalOfId) throw new HttpError(409, "A reversal cannot itself be reversed.");
    const [already] = await tx.select({ id: S.purchaseBill.id }).from(S.purchaseBill).where(and(eq(S.purchaseBill.reversalOfId, id), eq(S.purchaseBill.isPosted, true)));
    if (already) throw new HttpError(409, "This bill has already been reversed.");
    const [tagged] = (await tx.execute(sql`
      select e."entryNumber" as n from "StockEntryCost" c join "StockEntry" e on e.id = c."stockEntryId"
       where c."purchaseBillId" = ${id} and e."isConfirmed" and e."reversedAt" is null limit 1`)) as any[];
    if (tagged) throw new HttpError(409, `This bill is a factory cost of finished goods receipt ${tagged.n}; reverse the receipt before reversing the bill.`);
    await assertNotRegistered(tx, orig.mainBillId ?? orig.importCostForBillId ?? orig.id, "reverse");
    // a return took part of this charge off the Asset GL again, so it goes first
    if (orig.assetCapital && (await assetLinesReturned(tx, orig.importCostForBillId!))) throw new HttpError(409, "Reverse the goods bill's purchase returns first.");
    const assessmentTargetId = orig.importCostForBillId ?? orig.mainBillId ?? (orig.purchaseType.startsWith("GOODS_PURCHASE_") ? orig.id : null);
    if (assessmentTargetId) {
      await tx.select({ id: S.purchaseBill.id }).from(S.purchaseBill).where(eq(S.purchaseBill.id, assessmentTargetId)).for("update");
      const [assessment] = await tx.select({ id: S.purchaseImportAssessment.id }).from(S.purchaseImportAssessment)
        .where(and(eq(S.purchaseImportAssessment.importBillId, assessmentTargetId), sql`${S.purchaseImportAssessment.reversedAt} IS NULL`)).limit(1);
      if (assessment) throw new HttpError(409, "Delete the draft or reverse the active import-cost assessment before reversing this linked bill.");
    }
    if (!orig.returnOfBillId) {
      const returns = (await tx.execute(sql`
        select b.id from "PurchaseBill" b
         where b."returnOfBillId" = ${id} and b."isPosted" and not exists (select 1 from "PurchaseBill" r where r."reversalOfId" = b.id and r."isPosted")`)) as any[];
      if (returns.length) throw new HttpError(409, "Reverse this bill's purchase returns first.");
    }
    if (!orig.mainBillId) {
      const live = (await tx.execute(sql`
        select a.id from "PurchaseBill" a
         where a."mainBillId" = ${id} and a."isPosted" and a."reversalOfId" is null
           and not exists (select 1 from "PurchaseBill" r where r."reversalOfId" = a.id and r."isPosted")`)) as any[];
      if (live.length) throw new HttpError(409, "Reverse this bill's additional bills first.");
    }
    if (!orig.mainBillId && orig.purchaseType.startsWith("GOODS_PURCHASE_")) {
      const liveSources = (await tx.execute(sql`
        select s.id from "PurchaseBill" s
         where s."importCostForBillId" = ${id} and s."isPosted" and s."reversalOfId" is null
           and not exists (select 1 from "PurchaseBill" r where r."reversalOfId" = s.id and r."isPosted")
      `)) as any[];
      if (liveSources.length) throw new HttpError(409, "Reverse the linked service purchase bills before reversing this goods bill.");
    }

    const date = opts.date ? parseDate(opts.date, "date") : today();
    if (date.getTime() < orig.invoiceDate.getTime()) throw new HttpError(400, "A reversal cannot be dated before the bill it reverses.", "date");
    // The original bill is never edited; the reversal is a NEW bill and voucher, so it is the reversal's date that must be open.
    // (A bill from a locked period is corrected by reversing it in an open period; no password needed.)
    await guardPeriod(tx, orig.companyId, [date], opts.lockOverride, "date");
    const fy = await resolveFiscalYear(tx, orig.companyId, date, null);

    const [ojv] = await tx.select().from(S.journalVoucher).where(eq(S.journalVoucher.id, orig.journalVoucherId!));
    const ojl = await tx.select().from(S.journalVoucherLine).where(eq(S.journalVoucherLine.journalVoucherId, ojv.id)).orderBy(asc(S.journalVoucherLine.lineNumber));
    await assertGlEntryAllowed(tx, orig.companyId, ojl.map((line) => line.generalLedgerId), "PURCHASE_BILL");
    const swapped: JvRow[] = ojl.map((l) => ({ generalLedgerId: l.generalLedgerId, debit: toMicro(l.credit), credit: toMicro(l.debit), narration: `Reversal: ${l.narration ?? ""}`.slice(0, 500), agentId: l.agentId }));
    const rvNumber = `R-${ojv.voucherNumber}`.length <= 30 ? `R-${ojv.voucherNumber}` : `R-${ojv.id}`;
    const rjv = await writeVoucher(tx, { companyId: orig.companyId, branchId: orig.branchId, voucherNumber: rvNumber, voucherDate: date, fiscalYear: fy.code, remarks: `Reversal of purchase bill ${orig.invoiceNumber}${opts.reason ? `: ${opts.reason}` : ""}`.slice(0, 1024), reversalOfId: ojv.id }, swapped, actor);

    let number = `R-${orig.invoiceNumber}`.slice(0, 30), k = 1;
    while ((await tx.select({ id: S.purchaseBill.id }).from(S.purchaseBill).where(and(eq(S.purchaseBill.branchId, orig.branchId), eq(S.purchaseBill.fiscalYear, fy.code), eq(S.purchaseBill.invoiceNumber, number)))).length) number = `R${++k}-${orig.invoiceNumber}`.slice(0, 30);

    const [rb] = await tx.insert(S.purchaseBill).values({
      companyId: orig.companyId, branchId: orig.branchId, invoiceNumber: number, invoiceDate: date, fiscalYear: fy.code, invoiceType: orig.invoiceType, purchaseType: orig.purchaseType,
      vendorGLId: orig.vendorGLId, subLedgerId: orig.subLedgerId, agentId: orig.agentId, mainBillId: orig.mainBillId, reversalOfId: orig.id, journalVoucherId: rjv,
      dueDays: 0, basicAmount: orig.basicAmount, termAmount: orig.termAmount, totalAmount: orig.totalAmount, tdsApplicable: orig.tdsApplicable,
      remarks: `Reversal of ${orig.invoiceNumber}${opts.reason ? `: ${opts.reason}` : ""}`.slice(0, 1024),
      isPosted: true, postedAt: new Date(), postedBy: actor.userId, createdBy: actor.userId,
    }).returning({ id: S.purchaseBill.id });

    // copy lines and terms (amounts as they were; no challan / order links, no allocations)
    const olines = await tx.select().from(S.purchaseBillLine).where(eq(S.purchaseBillLine.purchaseBillId, orig.id)).orderBy(asc(S.purchaseBillLine.lineNumber));
    const lineMap = new Map<number, number>();
    await withInitialPostedChildInsert(tx, "PurchaseBillLine", rb.id, async () => {
      for (const l of olines) {
        const { id: oldId, purchaseBillId: _b, challanLineId: _c, purchaseOrderLineId: _o, returnOfLineId: _r, createdAt: _t, ...rest } = l;
        const [nl] = await tx.insert(S.purchaseBillLine).values({ ...rest, purchaseBillId: rb.id }).returning({ id: S.purchaseBillLine.id });
        lineMap.set(oldId, nl.id);
      }
    });
    // goods this bill brought into stock go out again (lines that a challan received stay in stock: the goods are still here)
    await reverseMovements(tx, { source: "PURCHASE_BILL", originalSourceId: orig.id, newSourceId: rb.id, date }, lineMap);
    const oterms = await tx.select().from(S.purchaseDocumentTerm).where(and(eq(S.purchaseDocumentTerm.documentType, "PURCHASE_BILL"), eq(S.purchaseDocumentTerm.documentId, orig.id)));
    await withInitialPostedChildInsert(tx, "PurchaseDocumentTerm", rb.id, async () => {
      for (const t of oterms) {
        const { id: _i, createdAt: _c, updatedAt: _u, documentId: _d, documentLineId, ...rest } = t;
        await tx.insert(S.purchaseDocumentTerm).values({ ...rest, documentId: rb.id, documentLineId: documentLineId ? lineMap.get(documentLineId)! : null });
      }
    });

    if (orig.mainBillId) {
      const ml = await tx.select({ id: S.purchaseBillLine.id }).from(S.purchaseBillLine).where(eq(S.purchaseBillLine.purchaseBillId, orig.mainBillId));
      await recomputeLanded(tx, ml.map((l) => l.id));
    }
    if (orig.importCostForBillId) {
      const ml = await tx.select({ id: S.purchaseBillLine.id }).from(S.purchaseBillLine).where(eq(S.purchaseBillLine.purchaseBillId, orig.importCostForBillId));
      await recomputeLanded(tx, ml.map((l) => l.id));
    }
    return { reversalBillId: rb.id, invoiceNumber: number, reversalVoucherId: rjv, voucherNumber: rvNumber };
  });
}

// A starting point for a bill from a confirmed challan: its header, and a line for everything not yet billed.
// Nothing is saved; the user reviews it (rates, terms) and saves it with savePurchaseBill.
export function billInputFromChallan(challanId: number, opts: Opts = {}): Promise<PurchaseBillInput> {
  return inTx(opts.tx, async (tx) => {
    const [c] = await tx.select().from(S.purchaseChallan).where(eq(S.purchaseChallan.id, challanId));
    if (!c) throw new HttpError(404, "Purchase challan not found.");
    if (!c.isConfirmed) throw new HttpError(409, "Confirm the challan before billing it.");
    const cls = await tx.select().from(S.purchaseChallanLine).where(eq(S.purchaseChallanLine.purchaseChallanId, challanId)).orderBy(asc(S.purchaseChallanLine.lineNumber));
    const billed = await billedByChallanLine(tx, cls.map((l) => l.id));
    const lines: BillLineInput[] = [];
    for (const l of cls) {
      const left = pending(toMicro(l.qty), billed.get(l.id) ?? ZERO);
      if (left === ZERO) continue;
      lines.push({ productId: l.productId, qty: fmt(left), unitId: l.unitId, rate: l.rate, challanLineId: l.id, purchaseOrderLineId: l.purchaseOrderLineId, locationId: l.locationId, batchNo: l.batchNo, manufactureDate: l.manufactureDate, expiryDate: l.expiryDate });
    }
    if (!lines.length) throw new HttpError(409, "Everything on this challan has already been billed.");
    return {
      companyId: c.companyId, branchId: c.branchId, invoiceDate: today(), vendorGLId: c.vendorGLId, subLedgerId: c.subLedgerId, agentId: c.agentId,
      purchaseChallanId: c.id, purchaseOrderId: c.purchaseOrderId, vendorInvoiceNo: null, lines, terms: [],
    };
  });
}
