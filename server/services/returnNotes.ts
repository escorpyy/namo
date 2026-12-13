import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";
import * as S from "../db/schema";
import { HttpError } from "../routes/_util";
import { priceTerms, type EngineTerm } from "../../shared/purchase-calculation";
import { guardPeriod, type LockOverride } from "./periodLock";
import { assertGlEntryAllowed } from "./glEntryControl";
import { assertMandatory, entryControlsOf, ruleOutcome } from "./entryControl";
import { assertStockCovers, recordMovements, reverseMovements } from "./stockLedger";
import { openDocuments } from "./billSettlement";
import { mergeRows, writeVoucher, type JvRow } from "./voucherWriter";
import { assertCustomerLedger } from "./salesInvoice";
import { type Actor, type Opts, type Tx, assertVendorLedger, inActorTx, inTx, optDate, parseDate, resolveFiscalYear, today } from "./purchase/common";
import { resolveLines } from "./purchase/lines";
import { type Micro, ZERO, fmt, roundTo, toMicro } from "./purchase/money";

// RETURN NOTES (see db/schema/returnNote.ts)
//   SALES return (credit note), against a sales invoice or without one:
//     Dr each line's sales-return ledger (the product's own; else its sales ledger)      Cr the customer
//     the terms are given back: VAT on the Dr side, a discount on the Cr side           the goods come into stock
//   PURCHASE return WITHOUT a bill (a return against a bill is purchase/purchaseReturn.ts):
//     Dr the vendor      Cr each line's purchase-return ledger (else purchase ledger), terms mirrored      the goods leave stock

export type ReturnKind = "SALES" | "PURCHASE";
export type ReturnNoteInput = {
  companyId: number;
  branchId: number;
  kind: ReturnKind;
  salesInvoiceId?: number | null; // SALES against an invoice; party, rates and terms then come from the invoice
  partyGLId?: number | null; // without a bill
  subLedgerId?: number | null;
  returnDate?: string | Date | null;
  reason?: string | null;
  partyNoteNo?: string | null;
  referenceNo?: string | null; // without a bill: the old bill's number and date, if known
  referenceDate?: string | Date | null;
  lines: { salesInvoiceLineId?: number | null; productId?: number | null; qty: string | number; rate?: string | number | null; locationId?: number | null; batchNo?: string | null; expiryDate?: string | Date | null }[];
  terms?: { termId: number; calcType?: "PERCENT" | "AMOUNT"; value?: string | number | null }[]; // without a bill only
};
type WriteOpts = Opts & { lockOverride?: LockOverride | null };

const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const money = (v: unknown) => fmt(toMicro(v as string), 2);
const share = (amount: Micro, part: Micro, whole: Micro): Micro => (whole === ZERO ? ZERO : part === whole ? amount : roundTo((amount * part) / whole, 2));
const like = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Quantity already sent back per sales invoice line (returns that still stand). */
export async function returnedQtyBySalesLine(tx: Tx, lineIds: number[]): Promise<Map<number, Micro>> {
  const out = new Map<number, Micro>();
  if (!lineIds.length) return out;
  const rows = (await tx.execute(sql`
    select l."salesInvoiceLineId" as id, sum(l.qty)::text as qty
      from "ReturnNoteLine" l join "ReturnNote" n on n.id = l."returnNoteId"
     where l."salesInvoiceLineId" in (${sql.join(lineIds.map((i) => sql`${i}`), sql`, `)}) and n."reversedAt" is null
     group by 1`)) as any[];
  for (const r of rows) out.set(Number(r.id), toMicro(r.qty));
  return out;
}

export async function standingReturnsOfInvoice(tx: Tx, invoiceId: number) {
  return (await tx.execute(sql`
    select n.id, n."noteNumber", to_char(n."noteDate",'YYYY-MM-DD') as "noteDate", n."totalAmount"::text as "totalAmount"
      from "ReturnNote" n where n."salesInvoiceId" = ${invoiceId} and n."reversedAt" is null order by n.id`)) as any[];
}

/** Why an invoice cannot have goods returned, or null when it can. */
async function whyNotReturnable(tx: Tx, inv: typeof S.salesInvoice.$inferSelect): Promise<string | null> {
  if (!inv.isPosted) return "Only a posted invoice can have goods returned. Edit the draft instead.";
  if (inv.reversalOfId) return "Goods cannot be returned from a reversal.";
  if (inv.salesType !== "GOODS_SALES") return "Only a goods invoice can have goods returned.";
  const [reversed] = await tx.select({ id: S.salesInvoice.id }).from(S.salesInvoice).where(and(eq(S.salesInvoice.reversalOfId, inv.id), eq(S.salesInvoice.isPosted, true)));
  return reversed ? "This invoice has been reversed." : null;
}

/** One invoice with what is left to return on each line. */
export function returnableInvoice(invoiceId: number, companyId: number, opts: { tx?: Tx } = {}) {
  return inTx(opts.tx, async (tx) => {
    const [inv] = await tx.select().from(S.salesInvoice).where(and(eq(S.salesInvoice.id, invoiceId), eq(S.salesInvoice.companyId, companyId)));
    if (!inv) throw new HttpError(404, "Sales invoice not found.");
    const why = await whyNotReturnable(tx, inv);
    if (why) throw new HttpError(409, why);
    const lines = await tx.select({ l: S.salesInvoiceLine, code: S.product.code, description: S.product.description, unit: S.productUnit.code })
      .from(S.salesInvoiceLine).innerJoin(S.product, eq(S.product.id, S.salesInvoiceLine.productId)).innerJoin(S.productUnit, eq(S.productUnit.id, S.salesInvoiceLine.unitId))
      .where(eq(S.salesInvoiceLine.salesInvoiceId, inv.id)).orderBy(asc(S.salesInvoiceLine.lineNumber));
    const back = await returnedQtyBySalesLine(tx, lines.map((x) => x.l.id));
    return {
      id: inv.id, number: inv.invoiceNumber, date: iso(inv.invoiceDate), partyGLId: inv.customerGLId, totalAmount: money(inv.totalAmount),
      lines: lines.map(({ l, code, description, unit }) => ({
        id: l.id, lineNumber: l.lineNumber, productId: l.productId, code, description, unit, qty: fmt(toMicro(l.qty)), rate: fmt(toMicro(l.rate)),
        returnableQty: fmt(toMicro(l.qty) - (back.get(l.id) ?? ZERO)),
      })),
    };
  });
}

/** The posted bills / invoices of one party that still have something that can be returned. */
export function returnableDocuments(o: { companyId: number; branchId: number; kind: ReturnKind; partyGLId: number }, opts: { tx?: Tx } = {}) {
  return inTx(opts.tx, async (tx) => {
    const rows = (await tx.execute(o.kind === "SALES"
      ? sql`select d.id, d."invoiceNumber" as number, to_char(d."invoiceDate",'YYYY-MM-DD') as date, d."totalAmount"::text as total, d."fiscalYear"
          from "SalesInvoice" d
         where d."companyId" = ${o.companyId} and d."branchId" = ${o.branchId} and d."customerGLId" = ${o.partyGLId} and d."isPosted" and d."reversalOfId" is null and d."salesType" = 'GOODS_SALES'
           and not exists (select 1 from "SalesInvoice" r where r."reversalOfId" = d.id and r."isPosted")
           and exists (select 1 from "SalesInvoiceLine" l where l."salesInvoiceId" = d.id
                         and l.qty > coalesce((select sum(rl.qty) from "ReturnNoteLine" rl join "ReturnNote" n on n.id = rl."returnNoteId" where rl."salesInvoiceLineId" = l.id and n."reversedAt" is null), 0))
         order by d."invoiceDate" desc, d.id desc limit 500`
      : sql`select d.id, d."invoiceNumber" as number, to_char(d."invoiceDate",'YYYY-MM-DD') as date, d."totalAmount"::text as total, d."fiscalYear"
          from "PurchaseBill" d
         where d."companyId" = ${o.companyId} and d."branchId" = ${o.branchId} and d."vendorGLId" = ${o.partyGLId} and d."isPosted" and d."reversalOfId" is null and d."returnOfBillId" is null
           and d."mainBillId" is null and d."importCostForBillId" is null and d."invoiceType" <> 'IMPORT' and d."purchaseType"::text like 'GOODS_PURCHASE_%'
           and not exists (select 1 from "PurchaseBill" r where r."reversalOfId" = d.id and r."isPosted")
           and exists (select 1 from "PurchaseBillLine" l where l."purchaseBillId" = d.id
                         and l.qty > coalesce((select sum(rl.qty) from "PurchaseBillLine" rl join "PurchaseBill" n on n.id = rl."purchaseBillId"
                                                where rl."returnOfLineId" = l.id and n."isPosted" and not exists (select 1 from "PurchaseBill" rr where rr."reversalOfId" = n.id and rr."isPosted")), 0))
         order by d."invoiceDate" desc, d.id desc limit 500`)) as any[];
    return rows.map((r) => ({ id: Number(r.id), number: String(r.number), date: String(r.date), fiscalYear: String(r.fiscalYear), totalAmount: money(r.total) }));
  });
}

async function nextNoteNumber(tx: Tx, branchId: number, fiscalYear: string, kind: ReturnKind) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('ReturnNote'), ${branchId})`);
  const prefix = kind === "SALES" ? "SR" : "PR";
  const [r] = (await tx.execute(sql`
    select coalesce(max(substring("noteNumber" from 3)::int), 0) as n from "ReturnNote"
     where "branchId" = ${branchId} and "fiscalYear" = ${fiscalYear} and kind = ${kind} and "noteNumber" ~ ${`^${prefix}[0-9]{1,9}$`}`)) as any[];
  return `${prefix}${String(Number(r.n) + 1).padStart(3, "0")}`;
}

async function returnLedgerOf(tx: Tx, kind: ReturnKind, product: { id: number; code: string; type: string }): Promise<number> {
  let gl: number | null | undefined;
  if (product.type === "STOCK") {
    const [d] = await tx.select().from(S.stockDetail).where(eq(S.stockDetail.productId, product.id));
    gl = kind === "SALES" ? d?.salesReturnGLId ?? d?.salesGLId : d?.purchaseReturnGLId ?? d?.purchaseGLId;
  } else {
    const [d] = await tx.select().from(S.nonStockDetail).where(eq(S.nonStockDetail.productId, product.id));
    gl = kind === "SALES" ? d?.salesGLId : d?.purchaseGLId;
  }
  const word = kind === "SALES" ? "sales" : "purchase";
  if (!gl) throw new HttpError(409, `Product ${product.code} has no ${word} return ledger or ${word} ledger set up, so it cannot be returned.`, "lines");
  return gl;
}

type NoteLine = { productId: number; unitId: number; qty: Micro; rate: Micro; basic: Micro; locationId: number | null; batchNo: string | null; expiryDate: Date | null; salesInvoiceLineId: number | null };
type NoteTerm = { lineIndex: number | null; name: string; sequence: number; nature: "ADDITIVE" | "DEDUCTIVE"; generalLedgerId: number; rate: string | null; amount: Micro };

/** Lines and terms of a return against an invoice: the goods' share of what was billed. */
async function fromInvoice(tx: Tx, input: ReturnNoteInput) {
  const [inv] = await tx.select().from(S.salesInvoice).where(and(eq(S.salesInvoice.id, input.salesInvoiceId!), eq(S.salesInvoice.companyId, input.companyId))).for("update");
  if (!inv) throw new HttpError(404, "Sales invoice not found.");
  const why = await whyNotReturnable(tx, inv);
  if (why) throw new HttpError(409, why);
  const olines = await tx.select().from(S.salesInvoiceLine).where(eq(S.salesInvoiceLine.salesInvoiceId, inv.id)).orderBy(asc(S.salesInvoiceLine.lineNumber));
  const byId = new Map(olines.map((l) => [l.id, l]));
  const already = await returnedQtyBySalesLine(tx, olines.map((l) => l.id));
  const seen = new Set<number>();
  const picks = input.lines.map((r, i) => {
    const line = byId.get(Number(r.salesInvoiceLineId));
    if (!line) throw new HttpError(400, `Row ${i + 1}: that line is not on this invoice.`, "lines");
    if (seen.has(line.id)) throw new HttpError(400, `Line ${line.lineNumber} is listed twice.`, "lines");
    seen.add(line.id);
    const qty = toMicro(r.qty);
    if (qty <= ZERO) throw new HttpError(400, `Line ${line.lineNumber}: the quantity to return must be more than zero.`, "lines");
    const left = toMicro(line.qty) - (already.get(line.id) ?? ZERO);
    if (qty > left) throw new HttpError(409, `Line ${line.lineNumber}: returning ${fmt(qty)} is more than what is left to return (${fmt(left)} of ${fmt(toMicro(line.qty))}).`, "lines");
    return { line, qty, basic: share(toMicro(line.basicAmount), qty, toMicro(line.qty)) };
  }).sort((a, b) => a.line.lineNumber - b.line.lineNumber);

  const lines: NoteLine[] = picks.map((p) => ({
    productId: p.line.productId, unitId: p.line.unitId, qty: p.qty, rate: toMicro(p.line.rate), basic: p.basic,
    locationId: p.line.locationId, batchNo: p.line.batchNo, expiryDate: p.line.expiryDate, salesInvoiceLineId: p.line.id,
  }));
  // header terms by the share of the invoice's basic amount, a line's own terms by that line's share
  const basicBack = picks.reduce((a, p) => a + p.basic, ZERO);
  const oterms = await tx.select({ t: S.salesDocumentTerm, name: S.salesTerm.name, masterGL: S.salesTerm.generalLedgerId }).from(S.salesDocumentTerm)
    .innerJoin(S.salesTerm, eq(S.salesTerm.id, S.salesDocumentTerm.termId))
    .where(and(eq(S.salesDocumentTerm.documentType, "SALES_INVOICE"), eq(S.salesDocumentTerm.documentId, inv.id)))
    .orderBy(asc(S.salesDocumentTerm.sequence), asc(S.salesDocumentTerm.id));
  const terms: NoteTerm[] = [];
  for (const { t, name, masterGL } of oterms) {
    let amount: Micro, lineIndex: number | null = null;
    if (t.documentLineId) {
      lineIndex = picks.findIndex((p) => p.line.id === t.documentLineId);
      if (lineIndex < 0) continue;
      amount = share(toMicro(t.finalAmount), picks[lineIndex].qty, toMicro(picks[lineIndex].line.qty));
    } else amount = share(toMicro(t.finalAmount), basicBack, toMicro(inv.basicAmount));
    if (amount === ZERO) continue;
    const gl = masterGL ?? t.generalLedgerId;
    if (!gl) throw new HttpError(409, `Term ${name} has no ledger, so the return cannot be posted.`);
    terms.push({ lineIndex, name, sequence: t.sequence, nature: t.nature, generalLedgerId: gl, rate: t.calcType === "PERCENT" && t.rate !== null ? String(t.rate) : null, amount });
  }
  return { inv, lines, terms };
}

/** Lines and terms of a return without a bill: the user says what came back, at what rate, with which whole-document terms. */
async function typedByHand(tx: Tx, input: ReturnNoteInput) {
  const resolved = await resolveLines(tx, input.companyId, input.lines.map((l) => ({ productId: Number(l.productId), qty: l.qty, rate: l.rate })));
  const lines: NoteLine[] = [];
  for (const [i, r] of resolved.entries()) {
    const given = input.lines[i], n = i + 1;
    if (r.productType !== "STOCK" && r.productType !== "NON_STOCK") throw new HttpError(400, `Line ${n}: only goods can be returned.`, "lines");
    if (r.rate <= ZERO) throw new HttpError(400, `Line ${n}: enter the rate the goods were ${input.kind === "SALES" ? "sold" : "bought"} at.`, "lines");
    const batchNo = given.batchNo?.trim() || null;
    if (batchNo && batchNo.length > 50) throw new HttpError(400, `Line ${n}: batch number can be up to 50 characters.`, "lines");
    const expiryDate = given.expiryDate ? optDate(given.expiryDate, "expiryDate") : null;
    if (r.tracksBatch && !batchNo) throw new HttpError(409, `Line ${n}: this product is batch-tracked; enter the batch number.`, "lines");
    if (r.tracksExpiry && !expiryDate && input.kind === "SALES") throw new HttpError(409, `Line ${n}: this product expires; enter the expiry date.`, "lines");
    const locationId = given.locationId ? Number(given.locationId) : null;
    if (locationId) {
      const [loc] = await tx.select({ id: S.location.id }).from(S.location).where(and(eq(S.location.id, locationId), eq(S.location.companyId, input.companyId), eq(S.location.isActive, true)));
      if (!loc) throw new HttpError(400, `Line ${n}: location not found in this company.`, "lines");
    }
    lines.push({ productId: r.productId, unitId: r.unitId, qty: r.qty, rate: r.rate, basic: r.basicAmount, locationId, batchNo, expiryDate, salesInvoiceLineId: null });
  }

  const master = input.kind === "SALES" ? S.salesTerm : S.purchaseTerm;
  const given = input.terms ?? [];
  const masters = await tx.select().from(master as typeof S.salesTerm).where(eq(master.companyId, input.companyId));
  const byId = new Map(masters.map((m) => [m.id, m]));
  const seen = new Set<number>();
  const engine: EngineTerm[] = given.map((g) => {
    const m = byId.get(Number(g.termId));
    if (!m || !m.isActive) throw new HttpError(400, "That term is not available in this company.", "terms");
    if (m.category === "COSTING" || m.isProductwise) throw new HttpError(400, `Term ${m.code} cannot be used on a return without a bill; only whole-document terms can.`, "terms");
    if (seen.has(m.id)) throw new HttpError(400, `Term ${m.code} is entered twice.`, "terms");
    seen.add(m.id);
    const rounded = m.category === "ROUNDED";
    const calcType = rounded ? "AMOUNT" : g.calcType ?? m.defaultCalcType;
    const raw = rounded ? "0" : g.value === null || g.value === undefined || g.value === "" ? (calcType === m.defaultCalcType ? m.defaultValue : null) : g.value;
    if (raw === null || raw === undefined) throw new HttpError(400, `Term ${m.code}: enter its ${calcType === "PERCENT" ? "rate" : "amount"}.`, "terms");
    const value = toMicro(raw as string);
    if (value < ZERO || (calcType === "PERCENT" && value > toMicro("99999.9999"))) throw new HttpError(400, `Term ${m.code}: that value is not allowed.`, "terms");
    return {
      key: m.id, termId: m.id, sequence: m.sequence, nature: m.nature, calcBase: m.calcBase, baseTermId: m.baseTermId, calcType,
      rate: calcType === "PERCENT" ? value : null, inputAmount: calcType === "AMOUNT" ? value : null, isOverridden: false, overrideAmount: null, lineKey: null,
      rounded, roundingMethod: m.roundingMethod,
    };
  });
  const missing = masters.filter((m) => m.isMandatory && m.isActive && !m.isProductwise && m.category !== "COSTING" && !seen.has(m.id)).map((m) => m.code);
  if (missing.length) throw new HttpError(409, `Mandatory term${missing.length > 1 ? "s" : ""} missing: ${missing.join(", ")}.`, "terms");
  const priced = priceTerms(lines.map((l, i) => ({ key: i, basicAmount: l.basic })), engine);
  const terms: NoteTerm[] = [];
  for (const e of [...engine].sort((a, b) => a.sequence - b.sequence)) {
    const m = byId.get(e.termId!)!, p = priced.results.get(e.key)!;
    if (p.finalAmount === ZERO) continue;
    if (!m.generalLedgerId) throw new HttpError(409, `Term ${m.code} has no ledger, so the return cannot be posted.`, "terms");
    terms.push({ lineIndex: null, name: m.name, sequence: m.sequence, nature: p.nature, generalLedgerId: m.generalLedgerId, rate: e.rate == null ? null : fmt(e.rate, 4), amount: p.finalAmount });
  }
  return { lines, terms };
}

export function createReturnNote(input: ReturnNoteInput, actor: Actor, opts: WriteOpts = {}) {
  const reason = input.reason?.trim() || null;
  return inActorTx({ ...actor, reason: reason ?? undefined }, opts.tx, async (tx) => {
    const sales = input.kind === "SALES";
    if (!sales && input.kind !== "PURCHASE") throw new HttpError(400, "Return kind must be SALES or PURCHASE.", "kind");
    if (!sales && input.salesInvoiceId) throw new HttpError(400, "A purchase return cannot be against a sales invoice.", "salesInvoiceId");
    if (!Array.isArray(input.lines) || !input.lines.length || input.lines.length > 500) throw new HttpError(400, "Enter at least one line to return (up to 500).", "lines");
    if (reason && reason.length > 200) throw new HttpError(400, "Reason can be up to 200 characters.", "reason");
    const partyNoteNo = input.partyNoteNo?.trim() || null;
    if (partyNoteNo && partyNoteNo.length > 30) throw new HttpError(400, "That note number can be up to 30 characters.", "partyNoteNo");
    const againstInvoice = !!input.salesInvoiceId;
    await assertMandatory(tx, input.companyId, sales ? "SALES_RETURN" : "PURCHASE_RETURN",
      sales ? { reason, creditNoteNo: partyNoteNo } : { reason, debitNoteNo: partyNoteNo }, { reason: "reason", creditNoteNo: "partyNoteNo", debitNoteNo: "partyNoteNo" });
    if (!againstInvoice && !reason) throw new HttpError(400, "Give a reason: this return has no bill behind it.", "reason");

    const source: { inv?: typeof S.salesInvoice.$inferSelect; lines: NoteLine[]; terms: NoteTerm[] } = againstInvoice ? await fromInvoice(tx, input) : await typedByHand(tx, input);
    const inv = source.inv ?? null;
    const branchId = inv?.branchId ?? input.branchId;
    const partyGLId = inv?.customerGLId ?? Number(input.partyGLId);
    const subLedgerId = inv ? inv.subLedgerId : input.subLedgerId ?? null;
    const [branch] = await tx.select({ id: S.branch.id }).from(S.branch).where(and(eq(S.branch.id, branchId), eq(S.branch.companyId, input.companyId)));
    if (!branch) throw new HttpError(400, "Branch not found in this company.", "branchId");
    if (!inv && !partyGLId) throw new HttpError(400, `Choose the ${sales ? "customer" : "vendor"}.`, "partyGLId");
    const party = sales
      ? await assertCustomerLedger(tx, input.companyId, partyGLId, subLedgerId, !inv)
      : await assertVendorLedger(tx, input.companyId, partyGLId, subLedgerId, { requireSubWhenFlagged: true });

    const date = input.returnDate ? parseDate(input.returnDate, "returnDate") : today();
    if (inv && date.getTime() < inv.invoiceDate.getTime()) throw new HttpError(400, "A return cannot be dated before the invoice it returns goods from.", "returnDate");
    await guardPeriod(tx, input.companyId, [date], opts.lockOverride, "returnDate");
    const fy = await resolveFiscalYear(tx, input.companyId, date, null);
    const referenceNo = inv ? null : input.referenceNo?.trim() || null;
    if (referenceNo && referenceNo.length > 40) throw new HttpError(400, "The old bill number can be up to 40 characters.", "referenceNo");
    const referenceDate = !inv && input.referenceDate ? parseDate(input.referenceDate, "referenceDate") : null;
    if (referenceDate && referenceDate.getTime() > date.getTime()) throw new HttpError(400, "The old bill cannot be dated after the return.", "referenceDate");

    const { lines, terms } = source;
    const basic = lines.reduce((a, l) => a + l.basic, ZERO);
    const termNet = terms.reduce((a, t) => a + (t.nature === "ADDITIVE" ? t.amount : -t.amount), ZERO);
    const total = basic + termNet;
    if (total <= ZERO) throw new HttpError(409, "The return total must be more than zero.");

    // purchase returns send goods away: they must be in stock
    if (!sales) await assertStockCovers(tx, { companyId: input.companyId, branchId }, lines.map((l, i) => ({ lineNumber: i + 1, productId: l.productId, qty: fmt(l.qty), locationId: l.locationId, batchNo: l.batchNo })));

    // Entry Control: more coming back than is still unpaid on the invoice means money already received covers goods returned.
    if (inv && !party.isCashOrBank) {
      const open = (await openDocuments(tx, { companyId: input.companyId, kind: "SALES_INVOICE", generalLedgerId: partyGLId })).find((d) => d.kind === "SALES_INVOICE" && d.id === inv.id);
      const outstanding = open ? toMicro(open.outstanding) : ZERO;
      if (total > outstanding) ruleOutcome((await entryControlsOf(tx, input.companyId)).SALES_RETURN.returnAfterPayment.rule, opts.acknowledge,
        `This return (${fmt(total, 2)}) is more than the ${fmt(outstanding, 2)} still outstanding on invoice ${inv.invoiceNumber}; receipts already cover some of these goods, so the customer is owed a refund.`, "lines");
    }

    const noteNumber = await nextNoteNumber(tx, branchId, fy.code, input.kind);
    const label = `${sales ? "Sales" : "Purchase"} return ${noteNumber}`;
    const against = inv ? ` of invoice ${inv.invoiceNumber}` : referenceNo ? ` of old bill ${referenceNo}` : " without a bill";

    const rows: JvRow[] = [];
    // a sales return debits returns and credits the customer; a purchase return is the mirror image
    const side = (debit: boolean, amount: Micro, generalLedgerId: number, narration: string): JvRow => ({ generalLedgerId, debit: debit ? amount : ZERO, credit: debit ? ZERO : amount, narration });
    for (const l of lines) {
      const [p] = await tx.select({ id: S.product.id, code: S.product.code, type: S.product.type }).from(S.product).where(eq(S.product.id, l.productId));
      if (l.basic !== ZERO) rows.push(side(sales, l.basic, await returnLedgerOf(tx, input.kind, p), label));
    }
    for (const t of terms) rows.push(side(sales === (t.nature === "ADDITIVE"), t.amount, t.generalLedgerId, `${t.name} ${label}`));
    rows.push({ ...side(!sales, total, partyGLId, `${label}${against}`), subLedgerId, agentId: inv?.agentId ?? null });
    const jv = mergeRows(rows);
    await assertGlEntryAllowed(tx, input.companyId, jv.map((r) => r.generalLedgerId), sales ? "SALES_RETURN" : "PURCHASE_RETURN");
    const dr = jv.reduce((a, r) => a + r.debit, ZERO), cr = jv.reduce((a, r) => a + r.credit, ZERO);
    if (dr !== cr) throw new HttpError(500, `Journal does not balance (Dr ${fmt(dr, 2)} / Cr ${fmt(cr, 2)}). Nothing was posted.`);

    const voucherNumber = `${sales ? "SRV" : "PRV"}-${fy.code}-${noteNumber}`.slice(0, 30);
    const voucherId = await writeVoucher(tx, { companyId: input.companyId, branchId, voucherNumber, voucherDate: date, fiscalYear: fy.code, remarks: `${label}${against}${reason ? `: ${reason}` : ""}`.slice(0, 1024), reversalOfId: null }, jv, actor);

    const [note] = await tx.insert(S.returnNote).values({
      companyId: input.companyId, branchId, kind: input.kind, noteNumber, noteDate: date, fiscalYear: fy.code, partyGLId, subLedgerId, agentId: inv?.agentId ?? null,
      salesInvoiceId: inv?.id ?? null, referenceNo, referenceDate, partyNoteNo, reason,
      basicAmount: fmt(basic, 2), termAmount: fmt(termNet, 2), totalAmount: fmt(total, 2), journalVoucherId: voucherId, createdBy: actor.userId,
    }).returning({ id: S.returnNote.id });
    const lineIds: number[] = [];
    for (const [i, l] of lines.entries()) {
      const [row] = await tx.insert(S.returnNoteLine).values({
        returnNoteId: note.id, lineNumber: i + 1, productId: l.productId, unitId: l.unitId, qty: fmt(l.qty), rate: fmt(l.rate), basicAmount: fmt(l.basic, 2),
        locationId: l.locationId, batchNo: l.batchNo, expiryDate: l.expiryDate, salesInvoiceLineId: l.salesInvoiceLineId,
      }).returning({ id: S.returnNoteLine.id });
      lineIds.push(row.id);
    }
    for (const t of terms) {
      await tx.insert(S.returnNoteTerm).values({
        returnNoteId: note.id, returnNoteLineId: t.lineIndex === null ? null : lineIds[t.lineIndex], termName: t.name, sequence: t.sequence, nature: t.nature,
        generalLedgerId: t.generalLedgerId, rate: t.rate, amount: fmt(t.amount, 2),
      });
    }
    await recordMovements(tx, { companyId: input.companyId, branchId, date, source: sales ? "SALES_RETURN" : "PURCHASE_RETURN", sourceId: note.id, direction: sales ? "IN" : "OUT" },
      lines.map((l, i) => ({ id: lineIds[i], productId: l.productId, qty: fmt(l.qty), locationId: l.locationId, batchNo: l.batchNo, expiryDate: l.expiryDate })));

    return { id: note.id, noteNumber, journalVoucherId: voucherId, voucherNumber, basicAmount: fmt(basic, 2), termAmount: fmt(termNet, 2), totalAmount: fmt(total, 2) };
  });
}

/** Undoes a note: the same voucher with Dr and Cr swapped and the opposite stock movements, dated the reversal date. */
export function reverseReturnNote(id: number, companyId: number, actor: Actor, opts: WriteOpts & { date?: string | Date | null; reason?: string | null } = {}) {
  const reason = opts.reason?.trim() || undefined;
  return inActorTx({ ...actor, reason }, opts.tx, async (tx) => {
    const [note] = await tx.select().from(S.returnNote).where(and(eq(S.returnNote.id, id), eq(S.returnNote.companyId, companyId))).for("update");
    if (!note) throw new HttpError(404, "Return not found.");
    if (note.reversedAt) throw new HttpError(409, "This return has already been reversed.");
    const date = opts.date ? parseDate(opts.date, "date") : today();
    if (date.getTime() < note.noteDate.getTime()) throw new HttpError(400, "A reversal cannot be dated before the return it reverses.", "date");
    await guardPeriod(tx, companyId, [date], opts.lockOverride, "date");
    const fy = await resolveFiscalYear(tx, companyId, date, null);

    const lines = await tx.select().from(S.returnNoteLine).where(eq(S.returnNoteLine.returnNoteId, id)).orderBy(asc(S.returnNoteLine.lineNumber));
    // taking back a sales return sends the goods out again: they must still be there
    if (note.kind === "SALES") await assertStockCovers(tx, { companyId, branchId: note.branchId }, lines.map((l) => ({ lineNumber: l.lineNumber, productId: l.productId, qty: l.qty, locationId: l.locationId, batchNo: l.batchNo })));

    const jvl = await tx.select().from(S.journalVoucherLine).where(eq(S.journalVoucherLine.journalVoucherId, note.journalVoucherId)).orderBy(asc(S.journalVoucherLine.lineNumber));
    const label = `Reversal of ${note.kind === "SALES" ? "sales" : "purchase"} return ${note.noteNumber}`;
    const rows: JvRow[] = jvl.map((l) => ({ generalLedgerId: l.generalLedgerId, subLedgerId: l.subLedgerId, agentId: l.agentId, debit: toMicro(l.credit), credit: toMicro(l.debit), narration: label }));
    const voucherNumber = `${note.kind === "SALES" ? "SRV" : "PRV"}-${note.fiscalYear}-${note.noteNumber}-R`.slice(-30);
    const voucherId = await writeVoucher(tx, { companyId, branchId: note.branchId, voucherNumber, voucherDate: date, fiscalYear: fy.code, remarks: `${label}${reason ? `: ${reason}` : ""}`.slice(0, 1024), reversalOfId: note.journalVoucherId }, rows, actor);
    await tx.update(S.returnNote).set({ reversedAt: new Date(), reversalVoucherId: voucherId }).where(eq(S.returnNote.id, id));
    await reverseMovements(tx, { source: note.kind === "SALES" ? "SALES_RETURN" : "PURCHASE_RETURN", originalSourceId: id, newSourceId: id, date }, new Map(lines.map((l) => [l.id, l.id])));
    return { id, voucherNumber, journalVoucherId: voucherId };
  });
}

export type ReturnListRow = {
  id: number; source: "NOTE" | "BILL"; noteNumber: string; noteDate: string; partyName: string; against: string | null; totalAmount: string; state: "POSTED" | "REVERSED";
};

/** The returns of one kind, newest first. Purchase returns against a bill live in PurchaseBill and are listed alongside the notes. */
export function listReturns(o: { companyId: number; branchId: number; fiscalYear: string; kind: ReturnKind; search?: string }, opts: { tx?: Tx } = {}) {
  return inTx(opts.tx, async (tx) => {
    const s = o.search?.trim() ? like(o.search.trim()) : null;
    const notes = sql`
      select n.id, 'NOTE' as source, n."noteNumber", n."noteDate" as d, g.name as "partyName", coalesce(si."invoiceNumber", n."referenceNo") as against, n."totalAmount"::text as total, (n."reversedAt" is not null) as reversed
        from "ReturnNote" n join "GeneralLedger" g on g.id = n."partyGLId" left join "SalesInvoice" si on si.id = n."salesInvoiceId"
       where n."companyId" = ${o.companyId} and n."branchId" = ${o.branchId} and n."fiscalYear" = ${o.fiscalYear} and n.kind = ${o.kind}`;
    const bills = sql`
      select b.id, 'BILL' as source, b."invoiceNumber", b."invoiceDate", g.name, o."invoiceNumber", b."totalAmount"::text,
             exists (select 1 from "PurchaseBill" r where r."reversalOfId" = b.id and r."isPosted")
        from "PurchaseBill" b join "GeneralLedger" g on g.id = b."vendorGLId" join "PurchaseBill" o on o.id = b."returnOfBillId"
       where b."companyId" = ${o.companyId} and b."branchId" = ${o.branchId} and b."fiscalYear" = ${o.fiscalYear} and b."isPosted"`;
    const all = o.kind === "PURCHASE" ? sql`${notes} union all ${bills}` : notes;
    const rows = (await tx.execute(sql`
      select x.id, x.source, x."noteNumber", to_char(x.d,'YYYY-MM-DD') as "noteDate", x."partyName", x.against, x.total, x.reversed from (${all}) x
       ${s ? sql`where x."noteNumber" ilike ${s} or x."partyName" ilike ${s} or x.against ilike ${s}` : sql``}
       order by x.d desc, x.id desc limit 500`)) as any[];
    return rows.map((r): ReturnListRow => ({ id: Number(r.id), source: r.source, noteNumber: r.noteNumber, noteDate: r.noteDate, partyName: r.partyName, against: r.against, totalAmount: money(r.total), state: r.reversed ? "REVERSED" : "POSTED" }));
  });
}

export type ReturnRegisterFilter = {
  companyId: number; branchId: number; kind: ReturnKind; from?: string; to?: string; partyGLId?: number;
  subLedgerId?: number; agentId?: number; productId?: number; locationId?: number; status?: string; limit?: number; offset?: number;
};

/** One report list for sales returns and purchase returns (both standalone notes and bill-linked purchase returns). */
export function listReturnRegister(f: ReturnRegisterFilter) {
  const noteWhere: SQL[] = [eq(S.returnNote.companyId, f.companyId), eq(S.returnNote.branchId, f.branchId), eq(S.returnNote.kind, f.kind)];
  const billWhere: SQL[] = [eq(S.purchaseBill.companyId, f.companyId), eq(S.purchaseBill.branchId, f.branchId), sql`(
    ${S.purchaseBill.returnOfBillId} is not null or exists (
      select 1 from "PurchaseBill" original_return where original_return.id = ${S.purchaseBill.reversalOfId} and original_return."returnOfBillId" is not null
    )
  )`];
  if (f.from) {
    const d = new Date(`${f.from}T00:00:00.000Z`);
    noteWhere.push(sql`${S.returnNote.noteDate} >= ${d}`); billWhere.push(sql`${S.purchaseBill.invoiceDate} >= ${d}`);
  }
  if (f.to) {
    const d = new Date(`${f.to}T00:00:00.000Z`);
    noteWhere.push(sql`${S.returnNote.noteDate} <= ${d}`); billWhere.push(sql`${S.purchaseBill.invoiceDate} <= ${d}`);
  }
  if (f.partyGLId) { noteWhere.push(eq(S.returnNote.partyGLId, f.partyGLId)); billWhere.push(eq(S.purchaseBill.vendorGLId, f.partyGLId)); }
  if (f.subLedgerId) { noteWhere.push(eq(S.returnNote.subLedgerId, f.subLedgerId)); billWhere.push(eq(S.purchaseBill.subLedgerId, f.subLedgerId)); }
  if (f.agentId) { noteWhere.push(eq(S.returnNote.agentId, f.agentId)); billWhere.push(eq(S.purchaseBill.agentId, f.agentId)); }
  if (f.productId) {
    noteWhere.push(sql`exists (select 1 from "ReturnNoteLine" l where l."returnNoteId" = ${S.returnNote.id} and l."productId" = ${f.productId})`);
    billWhere.push(sql`exists (select 1 from "PurchaseBillLine" l where l."purchaseBillId" = ${S.purchaseBill.id} and l."productId" = ${f.productId})`);
  }
  if (f.locationId) {
    noteWhere.push(sql`exists (select 1 from "ReturnNoteLine" l where l."returnNoteId" = ${S.returnNote.id} and l."locationId" = ${f.locationId})`);
    billWhere.push(sql`exists (select 1 from "PurchaseBillLine" l where l."purchaseBillId" = ${S.purchaseBill.id} and l."locationId" = ${f.locationId})`);
  }
  if (f.status) {
    if (!["DRAFT", "POSTED", "REVERSED", "REVERSAL"].includes(f.status)) throw new HttpError(400, `Unknown return status ${f.status}.`, "status");
    if (f.status === "DRAFT" || f.status === "REVERSAL") noteWhere.push(sql`false`);
    else noteWhere.push(f.status === "REVERSED" ? sql`${S.returnNote.reversedAt} is not null` : sql`${S.returnNote.reversedAt} is null`);
    const billReversed = sql`exists (select 1 from "PurchaseBill" reversed where reversed."reversalOfId" = ${S.purchaseBill.id} and reversed."isPosted")`;
    const baseReturn = sql`exists (select 1 from "PurchaseBill" original_return where original_return.id = ${S.purchaseBill.reversalOfId} and original_return."returnOfBillId" is not null)`;
    billWhere.push(f.status === "DRAFT" ? sql`${S.purchaseBill.reversalOfId} is null and not ${S.purchaseBill.isPosted}`
      : f.status === "REVERSAL" ? sql`${S.purchaseBill.reversalOfId} is not null and ${baseReturn}`
      : f.status === "REVERSED" ? sql`${S.purchaseBill.returnOfBillId} is not null and ${S.purchaseBill.isPosted} and ${billReversed}`
      : sql`${S.purchaseBill.returnOfBillId} is not null and ${S.purchaseBill.isPosted} and not ${billReversed}`);
  }

  return inTx(undefined, async (tx) => {
    const notes = sql`select n.id, 'NOTE'::text as source, n."noteNumber" as "documentNumber", n."noteDate" as "documentDate", n."fiscalYear",
      n."partyGLId", n."subLedgerId", n."agentId", sl.code as "subLedgerCode", sl.name as "subLedgerName", a.name as "agentName", g.code as "partyCode", g.name as "partyName",
      coalesce(si."invoiceNumber", n."referenceNo") as against, n."partyNoteNo" as "partyNoteNo",
      n."basicAmount"::text as "basicAmount", n."termAmount"::text as "termAmount", n."totalAmount"::text as "totalAmount",
      case when n."reversedAt" is not null then 'REVERSED' else 'POSTED' end::text as state
      from "ReturnNote" n join "GeneralLedger" g on g.id = n."partyGLId" left join "SubLedger" sl on sl.id = n."subLedgerId" left join "Agent" a on a.id = n."agentId"
      left join "SalesInvoice" si on si.id = n."salesInvoiceId"
      where ${sql.join(noteWhere, sql` and `)}`;
    const bills = f.kind === "PURCHASE" ? sql`union all select b.id, 'BILL'::text as source, b."invoiceNumber" as "documentNumber", b."invoiceDate" as "documentDate", b."fiscalYear",
      b."vendorGLId" as "partyGLId", b."subLedgerId", b."agentId", sl.code as "subLedgerCode", sl.name as "subLedgerName", a.name as "agentName", g.code as "partyCode", g.name as "partyName",
      coalesce(original_bill."invoiceNumber", reversal_original."invoiceNumber") as against, b."vendorInvoiceNo" as "partyNoteNo",
      b."basicAmount"::text as "basicAmount", b."termAmount"::text as "termAmount", b."totalAmount"::text as "totalAmount",
      case when b."reversalOfId" is not null then 'REVERSAL' when not b."isPosted" then 'DRAFT'
           when exists (select 1 from "PurchaseBill" r where r."reversalOfId" = b.id and r."isPosted") then 'REVERSED' else 'POSTED' end::text as state
      from "PurchaseBill" b join "GeneralLedger" g on g.id = b."vendorGLId" left join "SubLedger" sl on sl.id = b."subLedgerId" left join "Agent" a on a.id = b."agentId"
      left join "PurchaseBill" original_bill on original_bill.id = b."returnOfBillId"
      left join "PurchaseBill" reversal_original on reversal_original.id = b."reversalOfId"
      where ${sql.join(billWhere, sql` and `)}` : sql``;
    const all = sql`(${notes} ${bills})`;
    const [summary] = await tx.execute(sql`select count(*)::int as total,
      coalesce(sum(x."basicAmount"::numeric), 0)::text as "basicAmount", coalesce(sum(x."termAmount"::numeric), 0)::text as "termAmount",
      coalesce(sum(x."totalAmount"::numeric), 0)::text as "totalAmount" from ${all} x`) as any[];
    const limit = Math.max(1, Math.min(Math.trunc(f.limit ?? 100), 500)), offset = Math.max(0, Math.trunc(f.offset ?? 0));
    const rows = await tx.execute(sql`select x.id, x.source, x."documentNumber", to_char(x."documentDate", 'YYYY-MM-DD') as "documentDate", x."fiscalYear",
      x."partyGLId", x."subLedgerId", x."agentId", x."subLedgerCode", x."subLedgerName", x."agentName", x."partyCode", x."partyName", x.against, x."partyNoteNo", x."basicAmount", x."termAmount", x."totalAmount", x.state
      from ${all} x order by x."documentDate" desc, x.id desc, x.source limit ${limit} offset ${offset}`) as any[];
    return {
      total: Number(summary.total), summary: { basicAmount: money(summary.basicAmount), termAmount: money(summary.termAmount), totalAmount: money(summary.totalAmount) },
      rows: rows.map((r) => ({ ...r, id: Number(r.id), partyGLId: Number(r.partyGLId), subLedgerId: r.subLedgerId === null ? null : Number(r.subLedgerId), agentId: r.agentId === null ? null : Number(r.agentId),
        basicAmount: money(r.basicAmount), termAmount: money(r.termAmount), totalAmount: money(r.totalAmount) })),
    };
  });
}

export function getReturnNote(id: number, companyId: number, opts: { tx?: Tx } = {}) {
  return inTx(opts.tx, async (tx) => {
    const [n] = await tx.select().from(S.returnNote).where(and(eq(S.returnNote.id, id), eq(S.returnNote.companyId, companyId)));
    if (!n) throw new HttpError(404, "Return not found.");
    const lines = await tx.select({ l: S.returnNoteLine, code: S.product.code, description: S.product.description, unit: S.productUnit.code })
      .from(S.returnNoteLine).innerJoin(S.product, eq(S.product.id, S.returnNoteLine.productId)).innerJoin(S.productUnit, eq(S.productUnit.id, S.returnNoteLine.unitId))
      .where(eq(S.returnNoteLine.returnNoteId, id)).orderBy(asc(S.returnNoteLine.lineNumber));
    const terms = await tx.select().from(S.returnNoteTerm).where(eq(S.returnNoteTerm.returnNoteId, id)).orderBy(asc(S.returnNoteTerm.sequence), asc(S.returnNoteTerm.id));
    const [party] = await tx.select({ code: S.generalLedger.code, name: S.generalLedger.name }).from(S.generalLedger).where(eq(S.generalLedger.id, n.partyGLId));
    const vouchers = await tx.select({ id: S.journalVoucher.id, number: S.journalVoucher.voucherNumber }).from(S.journalVoucher)
      .where(inArray(S.journalVoucher.id, [n.journalVoucherId, ...(n.reversalVoucherId ? [n.reversalVoucherId] : [])]));
    const [inv] = n.salesInvoiceId ? await tx.select({ number: S.salesInvoice.invoiceNumber }).from(S.salesInvoice).where(eq(S.salesInvoice.id, n.salesInvoiceId)) : [];
    return {
      id: n.id, kind: n.kind as ReturnKind, noteNumber: n.noteNumber, noteDate: iso(n.noteDate)!, partyCode: party.code, partyName: party.name,
      salesInvoiceId: n.salesInvoiceId, invoiceNumber: inv?.number ?? null, referenceNo: n.referenceNo, referenceDate: iso(n.referenceDate), partyNoteNo: n.partyNoteNo, reason: n.reason,
      basicAmount: money(n.basicAmount), termAmount: money(n.termAmount), totalAmount: money(n.totalAmount), state: n.reversedAt ? "REVERSED" as const : "POSTED" as const,
      voucherNumber: vouchers.find((v) => v.id === n.journalVoucherId)?.number ?? null, reversalVoucherNumber: vouchers.find((v) => v.id === n.reversalVoucherId)?.number ?? null,
      lines: lines.map(({ l, code, description, unit }) => ({ id: l.id, lineNumber: l.lineNumber, code, description, unit, qty: fmt(toMicro(l.qty)), rate: fmt(toMicro(l.rate)), basicAmount: money(l.basicAmount), batchNo: l.batchNo })),
      terms: terms.map((t) => ({ id: t.id, name: t.termName, nature: t.nature, rate: t.rate === null ? null : fmt(toMicro(t.rate)), amount: money(t.amount) })),
    };
  });
}
