import { sql, type SQL } from "drizzle-orm";
import { db } from "../db";
import { HttpError } from "../routes/_util";
import { adToBs } from "../../src/lib/nepaliDate";
import { VAT_AMOUNTS, VAT_BOOKS, VAT_VALUE_AMOUNTS, type VatAmount, type VatBook, type VatBookData, type VatRegisterReport, type VatRow } from "../../shared/vatRegister";
import { ZERO, allocateByWeights, fmt, toMicro, type Micro } from "../../shared/purchase-calculation";
import { type Tx } from "./purchase/common";

// VAT REGISTERS from posted documents. Read-only.
//
//   sales            posted sales invoices
//   purchase         posted purchase bills; an import is listed from its posted cost assessment (that is where import VAT is)
//   sales return     return notes of kind SALES
//   purchase return  return bills (PurchaseBill.returnOfBillId) and return notes of kind PURCHASE
//
// A document's columns come from its VAT terms (a term with a VAT treatment): taxable value = what the VAT was worked out on; without VAT
// the document is exempt. Non-recoverable VAT is part of the cost, so it is not shown as tax. Round Off is left out: a book's total column is
// the sum of its value columns, without VAT. Whatever else cannot be placed is reported as a warning, never silently moved into a column.
//
// A reversed document: reversed in the same BS month, it is left out; reversed later, it stays in its own month and a negative row is
// entered in the month of the reversal, so a month that was already filed does not change.

type Term = { docId: number; lineId: number | null; amount: Micro; base: Micro; vat: "VAT" | "NON_RECOVERABLE" | null; rounding: boolean; deductive: boolean };
type Line = { docId: number; id: number; basic: Micro; qty: string; item: string; unit: string };
type Doc = { id: number; date: string; invoiceNo: string; declarationNo: string; partyName: string; pan: string; total: Micro; reversedOn: string | null };
type Split = { exempt: Micro; taxable: Micro; tax: Micro; unplaced: Micro; nonRecoverable: boolean };

const signed = (t: Term) => (t.deductive ? -t.amount : t.amount);

export function splitDocument(total: Micro, lines: Pick<Line, "id" | "basic">[], terms: Term[]): Split {
  const vatTerms = terms.filter((t) => t.vat === "VAT" && t.amount !== ZERO);
  const nonRecoverable = terms.some((t) => t.vat === "NON_RECOVERABLE" && t.amount !== ZERO);
  const rounding = terms.filter((t) => t.rounding).reduce((a, t) => a + signed(t), ZERO);
  const value = total - rounding;
  if (!vatTerms.length) return { exempt: value, taxable: ZERO, tax: ZERO, unplaced: ZERO, nonRecoverable };
  const tax = vatTerms.reduce((a, t) => a + signed(t), ZERO);
  const base = vatTerms.reduce((a, t) => a + (t.deductive ? -t.base : t.base), ZERO);
  const taxable = base !== ZERO ? base : value - tax; // a typed VAT amount with no base: everything but the tax
  let exempt = ZERO;
  if (vatTerms.every((t) => t.lineId !== null)) {
    const taxed = new Set(vatTerms.map((t) => t.lineId));
    for (const l of lines.filter((l) => !taxed.has(l.id)))
      exempt += terms.filter((t) => t.lineId === l.id && !t.rounding).reduce((a, t) => a + signed(t), l.basic);
  }
  return { exempt, taxable, tax, unplaced: value - tax - taxable - exempt, nonRecoverable };
}

const emptyRow = (d: Pick<Doc, "date" | "invoiceNo" | "declarationNo" | "partyName" | "pan">): VatRow => ({
  date: d.date, invoiceNo: d.invoiceNo, declarationNo: d.declarationNo, partyName: d.partyName, pan: d.pan,
  item: "", qty: "", unit: "", country: "", exportDeclarationNo: "", exportDeclarationDate: "",
  ...(Object.fromEntries(VAT_AMOUNTS.map((k) => [k, "0.00"])) as Record<VatAmount, string>),
});
type Amounts = Partial<Record<VatAmount, Micro>>;
function fill(row: VatRow, a: Amounts): VatRow {
  for (const [k, v] of Object.entries(a)) row[k as VatAmount] = fmt(v!, 2);
  row.total = fmt(VAT_VALUE_AMOUNTS.reduce((s, k) => s + (a[k] ?? ZERO), ZERO), 2);
  return row;
}
const negate = (row: VatRow, date: string): VatRow => {
  const out = { ...row, date };
  for (const k of VAT_AMOUNTS) if (toMicro(out[k]) !== ZERO) out[k] = fmt(-toMicro(out[k]), 2);
  if (out.qty) out.qty = `-${out.qty}`;
  return out;
};

const sameBsMonth = (a: string, b: string) => (adToBs(a) ?? a).slice(0, 7) === (adToBs(b) ?? b).slice(0, 7);

type Range = { companyId: number; branchId?: number | number[]; from: string; to: string };
const inRange = (r: Range, d: string) => d >= r.from && d <= r.to;

class Book {
  rows: VatRow[] = [];
  warnings: string[] = [];
  constructor(private range: Range) {}
  /** Enters a document's rows by the reversal rule above. Warnings are only raised for what is actually entered. */
  enter(doc: { date: string; reversedOn: string | null }, rows: VatRow[], warnings: string[] = []) {
    if (doc.reversedOn && sameBsMonth(doc.date, doc.reversedOn)) return;
    if (inRange(this.range, doc.date)) { this.rows.push(...rows); this.warnings.push(...warnings); }
    if (doc.reversedOn && inRange(this.range, doc.reversedOn)) {
      this.rows.push(...rows.map((r) => negate(r, doc.reversedOn!)));
      this.warnings.push(`${rows[0]?.invoiceNo}: reversed in a later month than it was entered, so it appears here as a negative row.`);
    }
  }
  result(): VatBookData {
    this.rows.sort((a, b) => a.date.localeCompare(b.date) || a.invoiceNo.localeCompare(b.invoiceNo, undefined, { numeric: true }));
    const totals = Object.fromEntries(VAT_AMOUNTS.map((k) => [k, fmt(this.rows.reduce((s, r) => s + toMicro(r[k]), ZERO), 2)])) as Record<VatAmount, string>;
    return { rows: this.rows, totals, warnings: [...new Set(this.warnings)] };
  }
}

const all = async (tx: Tx, q: SQL) => (await tx.execute(q)) as unknown as any[];
const ids = (list: number[]) => sql.join(list.map((i) => sql`${i}`), sql`, `);
const group = <T extends { docId: number }>(list: T[]) => list.reduce((m, x) => m.set(x.docId, [...(m.get(x.docId) ?? []), x]), new Map<number, T[]>());

// the party's name and PAN: the sub-ledger's own party when it has one, else the ledger's
const partyColumns = sql`coalesce(sp_gl.name, s.name, g.name) as "partyName", coalesce(sp."panNo", p."panNo", '') as pan`;
const partyJoins = (glColumn: SQL) => sql`
  join "GeneralLedger" g on g.id = ${glColumn}
  left join "Party" p on p."generalLedgerId" = g.id
  left join "SubLedger" s on s.id = d."subLedgerId"
  left join "Party" sp on sp.id = s."partyId"
  left join "GeneralLedger" sp_gl on sp_gl.id = sp."generalLedgerId"`;
const scope = (r: Range, dateColumn: SQL, reversalDate: SQL) => sql`
  d."companyId" = ${r.companyId} ${r.branchId ? sql`and d."branchId" in (${sql.join([r.branchId].flat().map((b) => sql`${b}`), sql`, `)})` : sql``}
  and (${dateColumn} between ${r.from}::date and ${r.to}::date or ${reversalDate} between ${r.from}::date and ${r.to}::date)`;
const toDoc = (x: any): Doc & Record<string, any> => ({ ...x, id: Number(x.id), total: toMicro(x.total), declarationNo: x.declarationNo ?? "", reversedOn: x.reversedOn ?? null });

async function termsOf(tx: Tx, side: "Sales" | "Purchase", documentType: string, docIds: number[]): Promise<Map<number, Term[]>> {
  if (!docIds.length) return new Map();
  const rows = await all(tx, sql`
    select t."documentId" as "docId", t."documentLineId" as "lineId", t."finalAmount"::text as amount, t."baseAmount"::text as base, t.nature::text as nature,
           t."vatTreatment"::text as treatment, m.category::text as category
      from ${sql.identifier(`${side}DocumentTerm`)} t join ${sql.identifier(`${side}Term`)} m on m.id = t."termId"
     where t."documentType" = ${documentType} and t."documentId" in (${ids(docIds)})`);
  return group(rows.map((x) => ({
    docId: Number(x.docId), lineId: x.lineId === null ? null : Number(x.lineId), amount: toMicro(x.amount), base: toMicro(x.base), deductive: x.nature === "DEDUCTIVE",
    rounding: x.category === "ROUNDED", vat: vatKind(x.treatment),
  })));
}
const vatKind = (treatment: string): Term["vat"] => (treatment === "NONE" ? null : treatment === "NON_RECOVERABLE_VAT" ? "NON_RECOVERABLE" : "VAT");

async function linesOf(tx: Tx, table: "SalesInvoiceLine" | "PurchaseBillLine" | "ReturnNoteLine", parent: string, docIds: number[]): Promise<Map<number, Line[]>> {
  if (!docIds.length) return new Map();
  const rows = await all(tx, sql`
    select l.${sql.identifier(parent)} as "docId", l.id, l."basicAmount"::text as basic, l.qty::text as qty, pr.description as item, u.code as unit
      from ${sql.identifier(table)} l join "Product" pr on pr.id = l."productId" join "ProductUnit" u on u.id = l."unitId"
     where l.${sql.identifier(parent)} in (${ids(docIds)}) order by l."lineNumber"`);
  return group(rows.map((x) => ({ docId: Number(x.docId), id: Number(x.id), basic: toMicro(x.basic), qty: plain(x.qty), item: x.item, unit: x.unit })));
}
const plain = (n: string) => (n.includes(".") ? n.replace(/\.?0+$/, "") : n);

function checks(doc: Doc, s: Split): string[] {
  const out: string[] = [];
  if (s.unplaced !== ZERO) out.push(`${doc.invoiceNo}: ${fmt(s.unplaced, 2)} of the document total is neither VAT nor part of the value the VAT was worked out on, so it is not in the book.`);
  if (s.nonRecoverable) out.push(`${doc.invoiceNo}: has non-recoverable VAT, which is counted as cost and not shown as tax.`);
  if (s.tax !== ZERO && !doc.pan) out.push(`${doc.invoiceNo}: ${doc.partyName} has no PAN.`);
  return out;
}

async function salesBook(tx: Tx, r: Range) {
  const book = new Book(r);
  const rows = (await all(tx, sql`
    select d.id, to_char(d."invoiceDate",'YYYY-MM-DD') as date, d."invoiceNumber" as "invoiceNo", d."totalAmount"::text as total, d."invoiceType"::text as type,
           d."finalDestination", d."customsDeclarationNo" as "exportNo", to_char(d."customsDeclarationDate",'YYYY-MM-DD') as "exportDate",
           to_char(rv."invoiceDate",'YYYY-MM-DD') as "reversedOn", ${partyColumns}
      from "SalesInvoice" d ${partyJoins(sql`d."customerGLId"`)}
      left join "SalesInvoice" rv on rv."reversalOfId" = d.id and rv."isPosted"
     where d."isPosted" and d."reversalOfId" is null and ${scope(r, sql`d."invoiceDate"`, sql`rv."invoiceDate"`)}`)).map(toDoc);
  const docIds = rows.map((d) => d.id);
  const [terms, lines] = [await termsOf(tx, "Sales", "SALES_INVOICE", docIds), await linesOf(tx, "SalesInvoiceLine", "salesInvoiceId", docIds)];
  for (const d of rows) {
    const s = splitDocument(d.total, lines.get(d.id) ?? [], terms.get(d.id) ?? []);
    const row = emptyRow(d), warn = checks(d, s);
    if (d.type === "EXPORT") {
      Object.assign(row, { country: d.finalDestination ?? "", exportDeclarationNo: d.exportNo ?? "", exportDeclarationDate: d.exportDate ?? "" });
      fill(row, { exportValue: s.exempt, taxable: s.taxable, tax: s.tax });
      if (!d.finalDestination || !d.exportNo || !d.exportDate) warn.push(`${d.invoiceNo}: export country, declaration number or declaration date is missing.`);
    } else fill(row, { exempt: s.exempt, taxable: s.taxable, tax: s.tax });
    book.enter(d, [row], warn);
  }
  return book.result();
}

/** Which pair of purchase columns a document belongs to. */
const columnsFor = (capital: boolean, imported: boolean, s: Pick<Split, "exempt" | "taxable" | "tax">): Amounts =>
  capital ? { exempt: s.exempt, capitalValue: s.taxable, capitalTax: s.tax }
    : imported ? { exempt: s.exempt, importValue: s.taxable, importTax: s.tax }
      : { exempt: s.exempt, taxable: s.taxable, tax: s.tax };

async function purchaseBook(tx: Tx, r: Range) {
  const book = new Book(r);
  const billQuery = (where: SQL) => sql`
    select d.id, to_char(d."invoiceDate",'YYYY-MM-DD') as date, coalesce(d."vendorInvoiceNo", d."invoiceNumber") as "invoiceNo", d."vendorInvoiceNo" as "vendorNo",
           d."totalAmount"::text as total, d."invoiceType"::text as type, d."purchaseType"::text as "purchaseType", d."mainBillId", i."customsDeclarationNo" as "declarationNo",
           mi."invoiceType"::text as "mainType", mi."purchaseType"::text as "mainPurchaseType",
           to_char(rv."invoiceDate",'YYYY-MM-DD') as "reversedOn", ${partyColumns}
      from "PurchaseBill" d ${partyJoins(sql`d."vendorGLId"`)}
      left join "PurchaseBillImportDetail" i on i."purchaseBillId" = coalesce(d."mainBillId", d.id)
      left join "PurchaseBill" mi on mi.id = d."mainBillId"
      left join "PurchaseBill" rv on rv."reversalOfId" = d.id and rv."isPosted"
     where d."isPosted" and d."reversalOfId" is null and d."returnOfBillId" is null and ${where}`;
  const bills = (await all(tx, billQuery(scope(r, sql`d."invoiceDate"`, sql`rv."invoiceDate"`)))).map(toDoc);
  const docIds = bills.map((d) => d.id);
  const [terms, lines] = [await termsOf(tx, "Purchase", "PURCHASE_BILL", docIds), await linesOf(tx, "PurchaseBillLine", "purchaseBillId", docIds)];
  // import goods bills that have an applied cost assessment: the book takes them from the assessment
  const assessed = new Set((await all(tx, sql`select distinct "importBillId" as id from "PurchaseImportAssessment" where "companyId" = ${r.companyId} and "isPosted" and "reversedAt" is null`)).map((x) => Number(x.id)));
  for (const d of bills) {
    const s = splitDocument(d.total, lines.get(d.id) ?? [], terms.get(d.id) ?? []);
    const additional = d.mainBillId !== null;
    const imported = d.type === "IMPORT" || d.mainType === "IMPORT";
    const capital = String(d.mainPurchaseType ?? d.purchaseType).endsWith("_CAPITAL");
    if (additional && s.tax === ZERO) {
      if (inRange(r, d.date)) book.warnings.push(`${d.invoiceNo}: additional charges bill without VAT, not entered.`);
      continue;
    }
    if (!additional && d.type === "IMPORT" && s.tax === ZERO) {
      if (!assessed.has(d.id) && inRange(r, d.date)) book.warnings.push(`${d.invoiceNo}: import bill without an applied cost assessment, so it is not in the book yet.`);
      continue;
    }
    const warn = checks(d, s);
    if (!d.vendorNo) warn.push(`${d.invoiceNo}: the vendor's invoice number is blank; our own bill number is shown.`);
    if (imported && !d.declarationNo) warn.push(`${d.invoiceNo}: import without a customs declaration number.`);
    book.enter(d, [fill(emptyRow(d), columnsFor(capital, imported, s))], warn);
  }

  // imports, from applied assessments (a reversed assessment is gone)
  const assessments = await all(tx, sql`
    select a.id, to_char(coalesce(i."customsDeclarationDate", a."assessmentDate"),'YYYY-MM-DD') as date, coalesce(d."vendorInvoiceNo", d."invoiceNumber") as "invoiceNo",
           coalesce(i."customsDeclarationNo", a."referenceNo", '') as "declarationNo", a."cifValue"::text as cif, d."invoiceType"::text as type,
           a."vatTaxableValue"::text as "vatTaxable", a."vatExemptValue"::text as "vatExempt", a."vatGoodsCounted" as "goodsCounted", d.id as "billId", d."purchaseType"::text as "purchaseType",
           to_char(rv."invoiceDate",'YYYY-MM-DD') as "reversedOn", ${partyColumns}
      from "PurchaseImportAssessment" a
      join "PurchaseBill" d on d.id = a."importBillId" ${partyJoins(sql`d."vendorGLId"`)}
      left join "PurchaseBillImportDetail" i on i."purchaseBillId" = d.id
      left join "PurchaseBill" rv on rv."reversalOfId" = d.id and rv."isPosted"
     where a."companyId" = ${r.companyId} ${r.branchId ? sql`and a."branchId" in (${sql.join([r.branchId].flat().map((b) => sql`${b}`), sql`, `)})` : sql``} and a."isPosted" and a."reversedAt" is null
       and coalesce(i."customsDeclarationDate", a."assessmentDate") between ${r.from}::date and ${r.to}::date
     order by a.id`);
  if (assessments.length) {
    const vat = await all(tx, sql`
      select t."assessmentId" as id, t."finalAmount"::text as amount, t."baseAmount"::text as base, t.nature::text as nature, t."vatTreatment"::text as treatment
        from "PurchaseImportAssessmentTerm" t where t."assessmentId" in (${ids(assessments.map((a) => Number(a.id)))})`);
    const all_ = await all(tx, sql`
      select distinct a."importBillId" as id from "PurchaseImportAssessment" a join "PurchaseImportAssessmentTerm" t on t."assessmentId" = a.id
       where a."companyId" = ${r.companyId} and a."isPosted" and a."reversedAt" is null and t."finalAmount" <> 0 and t."vatTreatment" in ('INPUT_VAT', 'IMPORT_INPUT_VAT')`);
    const billHasVat = new Set(all_.map((x) => Number(x.id)));
    // bills with a recorded taxable / exempt split, and whether one of those (or an older assessment with VAT) has declared the goods
    const split_ = await all(tx, sql`
      select a."importBillId" as id, bool_or(a."vatGoodsCounted" or (a."vatTaxableValue" is null and exists (
               select 1 from "PurchaseImportAssessmentTerm" t where t."assessmentId" = a.id and t."finalAmount" <> 0 and t."vatTreatment" in ('INPUT_VAT', 'IMPORT_INPUT_VAT')))) as counted
        from "PurchaseImportAssessment" a where a."companyId" = ${r.companyId} and a."isPosted" and a."reversedAt" is null
       group by a."importBillId" having bool_or(a."vatTaxableValue" is not null)`);
    const hasSplit = new Set(split_.map((x) => Number(x.id)));
    const goodsMissing = new Set(split_.filter((x) => !x.counted).map((x) => Number(x.id)));
    const exemptDone = new Set<number>();
    for (const a of assessments) {
      if (a.reversedOn) continue; // the goods bill itself was reversed
      const own = vat.filter((t) => Number(t.id) === Number(a.id) && vatKind(t.treatment) === "VAT" && toMicro(t.amount) !== ZERO);
      const sign = (t: any, v: string) => (t.nature === "DEDUCTIVE" ? -toMicro(v) : toMicro(v));
      const tax = own.reduce((s, t) => s + sign(t, t.amount), ZERO);
      const base = own.reduce((s, t) => s + sign(t, t.base), ZERO);
      const billId = Number(a.billId), capital = String(a.purchaseType).endsWith("_CAPITAL");
      let split: Pick<Split, "exempt" | "taxable" | "tax">;
      const imported = a.type === "IMPORT";
      if (a.vatTaxable !== null) {
        const taxable = toMicro(a.vatTaxable), exempt = toMicro(a.vatExempt ?? "0");
        if (goodsMissing.has(billId)) book.warnings.push(`${a.invoiceNo}: the assessment that declared the goods has been reversed, so their value is not in the book. Reverse and apply this one again.`);
        if (tax === ZERO && taxable !== ZERO) book.warnings.push(`${a.invoiceNo}: ${fmt(taxable, 2)} is marked taxable but no import VAT is entered, so it is not in the book.`);
        split = { exempt, taxable: tax === ZERO ? ZERO : taxable, tax };
        if (split.exempt === ZERO && split.taxable === ZERO && tax === ZERO) continue;
      } else if (tax !== ZERO) split = { exempt: ZERO, taxable: base, tax };
      // a local bill is in the book from the bill itself
      else if (imported && !billHasVat.has(billId) && !hasSplit.has(billId) && !exemptDone.has(billId)) {
        exemptDone.add(billId);
        split = { exempt: toMicro(a.cif), taxable: ZERO, tax: ZERO };
        book.warnings.push(`${a.invoiceNo}: the cost assessment has no recoverable import VAT, so its CIF value is entered as exempt.`);
      } else continue;
      if (imported && !a.declarationNo) book.warnings.push(`${a.invoiceNo}: import without a customs declaration number.`);
      book.rows.push(fill(emptyRow(a), columnsFor(capital, imported, split)));
    }
  }
  return book.result();
}

/** One row per returned line; the document's value columns are shared over the lines by their basic amount, exact to the paisa. */
function returnRows(doc: Doc, lines: Line[], parts: Amounts): VatRow[] {
  const weights = lines.map((l) => l.basic);
  const weightless = weights.every((w) => w === ZERO);
  const shared = Object.entries(parts).map(([k, v]) => {
    const split = allocateByWeights(v! < ZERO ? -v! : v!, weightless ? weights.map(() => 1n) : weights);
    return [k, split.map((x) => (v! < ZERO ? -x : x))] as const;
  });
  return lines.map((l, i) => fill({ ...emptyRow(doc), item: l.item, qty: l.qty, unit: l.unit }, Object.fromEntries(shared.map(([k, v]) => [k, v[i]])) as Amounts));
}
/** Return rows with each line's own VAT kept on its own line when the VAT is line-wise. */
function splitReturn(doc: Doc, lines: Line[], terms: Term[], place: (s: Pick<Split, "exempt" | "taxable" | "tax">) => Amounts) {
  const s = splitDocument(doc.total, lines, terms);
  const vatTerms = terms.filter((t) => t.vat === "VAT" && t.amount !== ZERO);
  if (!vatTerms.length || vatTerms.some((t) => t.lineId === null)) return { s, rows: returnRows(doc, lines, place(s)) };
  const rows = lines.flatMap((l) => {
    const own = terms.filter((t) => t.lineId === l.id && !t.rounding);
    const total = own.reduce((a, t) => a + signed(t), l.basic);
    return returnRows(doc, [l], place(splitDocument(total, [l], own)));
  });
  return { s, rows };
}

async function salesReturnBook(tx: Tx, r: Range) {
  const book = new Book(r);
  const notes = await returnNotes(tx, r, "SALES");
  for (const d of notes.docs) {
    const { s, rows } = splitReturn(d, notes.lines.get(d.id) ?? [], notes.terms.get(d.id) ?? [], (x) => ({ exempt: x.exempt, taxable: x.taxable, tax: x.tax }));
    const warn = checks(d, s);
    if (d.exportReturn) warn.push(`${d.invoiceNo}: return of an export sale; this book has no export column, so it is entered as exempt.`);
    book.enter(d, rows, warn);
  }
  return book.result();
}

async function returnNotes(tx: Tx, r: Range, kind: "SALES" | "PURCHASE") {
  const docs = (await all(tx, sql`
    select d.id, to_char(d."noteDate",'YYYY-MM-DD') as date, ${kind === "SALES" ? sql`d."noteNumber"` : sql`coalesce(d."partyNoteNo", d."noteNumber")`} as "invoiceNo",
           d."totalAmount"::text as total, coalesce(si."invoiceType"::text = 'EXPORT', false) as "exportReturn",
           to_char(rv."voucherDate",'YYYY-MM-DD') as "reversedOn", ${partyColumns}
      from "ReturnNote" d ${partyJoins(sql`d."partyGLId"`)}
      left join "SalesInvoice" si on si.id = d."salesInvoiceId"
      left join "JournalVoucher" rv on rv.id = d."reversalVoucherId"
     where d.kind = ${kind} and ${scope(r, sql`d."noteDate"`, sql`rv."voucherDate"`)}`)).map(toDoc);
  const docIds = docs.map((d) => d.id);
  const lines = await linesOf(tx, "ReturnNoteLine", "returnNoteId", docIds);
  // A return note keeps each term's name and ledger, not the VAT treatment: take it from the term master of that name, else of that ledger.
  const side = kind === "SALES" ? "SalesTerm" : "PurchaseTerm";
  const termRows = docIds.length ? await all(tx, sql`
    select t."returnNoteId" as "docId", t."returnNoteLineId" as "lineId", t.amount::text as amount, t.nature, t.sequence, m.category::text as category,
           m."vatTreatment"::text as treatment, m."calcBase"::text as "calcBase"
      from "ReturnNoteTerm" t
      left join lateral (select category, "vatTreatment", "calcBase" from ${sql.identifier(side)} x
                          where x."companyId" = ${r.companyId} and (x.name = t."termName" or x."generalLedgerId" = t."generalLedgerId")
                          order by (x.name = t."termName") desc, (x."generalLedgerId" = t."generalLedgerId") desc nulls last, x.id limit 1) m on true
     where t."returnNoteId" in (${ids(docIds)}) order by t."returnNoteId", t.sequence, t.id`) : [];
  const terms = new Map<number, Term[]>();
  for (const [docId, list] of group(termRows.map((x) => ({ ...x, docId: Number(x.docId) })))) {
    const done: (Term & { sequence: number })[] = [];
    for (const x of list) {
      const lineId = x.lineId === null ? null : Number(x.lineId);
      // the base is not stored either: the line(s) it is on, plus the earlier terms when the master works on the running total
      const own = (lines.get(docId) ?? []).filter((l) => lineId === null || l.id === lineId).reduce((a, l) => a + l.basic, ZERO);
      const earlier = x.calcBase === "ITEM_VALUE" ? ZERO : done.filter((t) => t.sequence < x.sequence && !t.rounding && (lineId === null || t.lineId === lineId)).reduce((a, t) => a + signed(t), ZERO);
      done.push({ docId, lineId, sequence: x.sequence, amount: toMicro(x.amount), base: own + earlier, deductive: x.nature === "DEDUCTIVE", rounding: x.category === "ROUNDED", vat: x.treatment ? vatKind(x.treatment) : null });
    }
    terms.set(docId, done);
  }
  return { docs, lines, terms };
}

async function purchaseReturnBook(tx: Tx, r: Range) {
  const book = new Book(r);
  // returns against a bill
  const bills = (await all(tx, sql`
    select d.id, to_char(d."invoiceDate",'YYYY-MM-DD') as date, coalesce(d."vendorInvoiceNo", d."invoiceNumber") as "invoiceNo", d."totalAmount"::text as total,
           d."purchaseType"::text as "purchaseType", d."invoiceType"::text as type, to_char(rv."invoiceDate",'YYYY-MM-DD') as "reversedOn", ${partyColumns}
      from "PurchaseBill" d ${partyJoins(sql`d."vendorGLId"`)}
      left join "PurchaseBill" rv on rv."reversalOfId" = d.id and rv."isPosted"
     where d."isPosted" and d."returnOfBillId" is not null and ${scope(r, sql`d."invoiceDate"`, sql`rv."invoiceDate"`)}`)).map(toDoc);
  const billIds = bills.map((d) => d.id);
  const [terms, lines] = [await termsOf(tx, "Purchase", "PURCHASE_BILL", billIds), await linesOf(tx, "PurchaseBillLine", "purchaseBillId", billIds)];
  for (const d of bills) {
    const { s, rows } = splitReturn(d, lines.get(d.id) ?? [], terms.get(d.id) ?? [], (x) => columnsFor(String(d.purchaseType).endsWith("_CAPITAL"), d.type === "IMPORT", x));
    book.enter(d, rows, checks(d, s));
  }
  // returns without a bill
  const notes = await returnNotes(tx, r, "PURCHASE");
  for (const d of notes.docs) {
    const { s, rows } = splitReturn(d, notes.lines.get(d.id) ?? [], notes.terms.get(d.id) ?? [], (x) => columnsFor(false, false, x));
    book.enter(d, rows, checks(d, s));
  }
  return book.result();
}

export async function vatRegisters(range: Range, opts: { tx?: Tx } = {}): Promise<VatRegisterReport> {
  const run = async (tx: Tx): Promise<VatRegisterReport> => {
    const [co] = await all(tx, sql`select name, "legalName", coalesce("vatNo", "panNo", '') as pan from "Company" where id = ${range.companyId}`);
    if (!co) throw new HttpError(404, "Company not found.", "companyId");
    const books = {} as Record<VatBook, VatBookData>;
    const build = { sales: salesBook, purchase: purchaseBook, salesReturn: salesReturnBook, purchaseReturn: purchaseReturnBook };
    for (const b of VAT_BOOKS) books[b] = await build[b](tx, range);
    const tax = (b: VatBook) => toMicro(books[b].totals.tax) + toMicro(books[b].totals.importTax) + toMicro(books[b].totals.capitalTax);
    return {
      company: { name: co.legalName || co.name, pan: co.pan }, from: range.from, to: range.to, books,
      summary: {
        salesTax: fmt(tax("sales"), 2), salesReturnTax: fmt(tax("salesReturn"), 2), purchaseTax: fmt(tax("purchase"), 2), purchaseReturnTax: fmt(tax("purchaseReturn"), 2),
        netPayable: fmt(tax("sales") - tax("salesReturn") - (tax("purchase") - tax("purchaseReturn")), 2),
      },
    };
  };
  return opts.tx ? run(opts.tx) : (db.transaction(run, { isolationLevel: "repeatable read", accessMode: "read only" }) as Promise<VatRegisterReport>);
}
