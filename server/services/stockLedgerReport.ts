import { eq, inArray } from "drizzle-orm";
import { db } from "../db";
import * as S from "../db/schema";
import { HttpError } from "../routes/_util";
import { div, fmt, toMicro, ZERO } from "./purchase/money";
import { replayProduct, type CostMethod, type Replay } from "./stockCostReplay";
import { loadCostInfo, loadMovements, type Mov } from "./stockValuation";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// STOCK LEDGER REPORT: every stock movement of a branch in a period, product by product, with a running balance.
//   Quantity only        : in, out, balance (the product's, and the location + batch's own).
//   Quantity and value   : the same plus value. Value uses the Stock Valuation rules (stockCostReplay.ts), so the closing value of a product here is
//                          the Stock Valuation figure for the same date. The value of a movement is the CHANGE in the product's stock value it caused,
//                          so opening + in - out = closing always adds up. A receipt also shows its own cost (receiptCost), which can differ from its
//                          change in value because a weighted average is taken over all receipts to date, not as a moving average.
// Nothing is stored: the report replays StockMovement (the periodic method keeps no cost on a movement).

export const MAX_LEDGER_ROWS = 20000;

export type StockLedgerRow = {
  key: string; kind: "OPENING" | "MOVEMENT"; date: string;
  productId: number; code: string; product: string; unit: string; group: string; subGroup: string; category: string | null;
  locationId: number | null; location: string | null; batchNo: string | null;
  sourceType: string; /** stock entries only */ reason?: string | null; remarks?: string | null; docLabel: string; docNo: string; docId: number | null; screen: string | null; party: string;
  /** signed movement quantity (0 on an opening row) */ qty: string;
  /** an opening row: the quantity of this location + batch brought forward (0 on a movement) */ openQty: string;
  /** the product's balance after this movement; null on an opening row */ balanceQty: string | null;
  /** this location + batch's balance after this movement; null on an opening row */ bucketQty: string | null;
  // value mode only
  openValue?: string; value?: string; balanceValue?: string | null; rate?: string | null; balanceRate?: string | null; receiptCost?: string | null; missingCost?: boolean;
};
export type StockLedgerResult = { from: string; to: string; valued: boolean; rows: StockLedgerRow[] };

const bucketKey = (m: { locationId: number | null; batchNo: string | null }) => `${m.locationId ?? 0}|${m.batchNo ?? ""}`;

// ---------- the documents behind the movements ----------
const ENTRY: Record<string, { label: string; screen: string }> = {
  TRANSFER: { label: "Stock transfer", screen: "stock-transfer" }, ADJUSTMENT: { label: "Stock adjustment", screen: "stock-adjustment" },
  ISSUE: { label: "Stock issue", screen: "stock-issue" }, CONSUMPTION: { label: "Stock consumption", screen: "stock-consumption" },
  ISSUE_RETURN: { label: "Stock issue return", screen: "stock-issue-return" }, FINISHED_GOODS: { label: "Finished goods receipt", screen: "stock-finished-goods" },
  PHYSICAL: { label: "Physical stock", screen: "physical-stock" },
};
type DocInfo = { label: string; no: string; screen: string | null; party: string; reason?: string | null; remarks?: string | null };

async function documentsOf(tx: Tx | typeof db, movs: Mov[]): Promise<Map<string, DocInfo>> {
  const ids = (type: string) => [...new Set(movs.filter((m) => m.st === type).map((m) => m.sid))];
  const out = new Map<string, DocInfo>();
  const notesOf = new Map<string, { reason: string | null; remarks: string | null }>();
  const pending: { key: string; label: string; no: string; screen: string; gl: number | null }[] = [];

  const bills = ids("PURCHASE_BILL");
  if (bills.length) for (const r of await tx.select({ id: S.purchaseBill.id, no: S.purchaseBill.invoiceNumber, gl: S.purchaseBill.vendorGLId, ret: S.purchaseBill.returnOfBillId, rev: S.purchaseBill.reversalOfId }).from(S.purchaseBill).where(inArray(S.purchaseBill.id, bills)))
    pending.push({ key: `PURCHASE_BILL:${r.id}`, label: r.ret !== null ? "Purchase return" : r.rev !== null ? "Purchase bill reversal" : "Purchase bill", no: r.no, screen: "purchase-bills", gl: r.gl });
  const pch = ids("PURCHASE_CHALLAN");
  if (pch.length) for (const r of await tx.select({ id: S.purchaseChallan.id, no: S.purchaseChallan.challanNumber, gl: S.purchaseChallan.vendorGLId }).from(S.purchaseChallan).where(inArray(S.purchaseChallan.id, pch)))
    pending.push({ key: `PURCHASE_CHALLAN:${r.id}`, label: "Purchase challan", no: r.no, screen: "purchase-challans", gl: r.gl });
  const inv = ids("SALES_INVOICE");
  if (inv.length) for (const r of await tx.select({ id: S.salesInvoice.id, no: S.salesInvoice.invoiceNumber, gl: S.salesInvoice.customerGLId, rev: S.salesInvoice.reversalOfId }).from(S.salesInvoice).where(inArray(S.salesInvoice.id, inv)))
    pending.push({ key: `SALES_INVOICE:${r.id}`, label: r.rev !== null ? "Sales invoice reversal" : "Sales invoice", no: r.no, screen: "sales-invoices", gl: r.gl });
  const sch = ids("SALES_CHALLAN");
  if (sch.length) for (const r of await tx.select({ id: S.salesChallan.id, no: S.salesChallan.challanNumber, gl: S.salesChallan.customerGLId }).from(S.salesChallan).where(inArray(S.salesChallan.id, sch)))
    pending.push({ key: `SALES_CHALLAN:${r.id}`, label: "Sales challan", no: r.no, screen: "sales-challans", gl: r.gl });
  const notes = [...ids("SALES_RETURN"), ...ids("PURCHASE_RETURN")];
  if (notes.length) for (const r of await tx.select({ id: S.returnNote.id, no: S.returnNote.noteNumber, gl: S.returnNote.partyGLId, kind: S.returnNote.kind }).from(S.returnNote).where(inArray(S.returnNote.id, notes))) {
    const sales = r.kind === "SALES";
    pending.push({ key: `${sales ? "SALES_RETURN" : "PURCHASE_RETURN"}:${r.id}`, label: sales ? "Sales return" : "Purchase return", no: r.no, screen: sales ? "sales-returns" : "purchase-returns", gl: r.gl });
  }
  const entries = ids("STOCK_ENTRY");
  if (entries.length) for (const r of await tx.select({ id: S.stockEntry.id, no: S.stockEntry.entryNumber, type: S.stockEntry.entryType, reason: S.stockEntry.reason, remarks: S.stockEntry.remarks }).from(S.stockEntry).where(inArray(S.stockEntry.id, entries))) {
    notesOf.set(`STOCK_ENTRY:${r.id}`, { reason: r.reason, remarks: r.remarks });
    pending.push({ key: `STOCK_ENTRY:${r.id}`, label: ENTRY[r.type]?.label ?? "Stock entry", no: r.no, screen: ENTRY[r.type]?.screen ?? "", gl: null });
  }

  const glIds = [...new Set(pending.flatMap((p) => (p.gl === null ? [] : [p.gl])))];
  const names = new Map(glIds.length ? (await tx.select({ id: S.generalLedger.id, name: S.generalLedger.name }).from(S.generalLedger).where(inArray(S.generalLedger.id, glIds))).map((r) => [r.id, r.name] as const) : []);
  for (const p of pending) out.set(p.key, { label: p.label, no: p.no, screen: p.screen || null, party: p.gl === null ? "" : names.get(p.gl) ?? "", ...notesOf.get(p.key) });
  return out;
}

export async function stockLedgerReport(tx: Tx | typeof db, q: { companyId: number; branchId: number; from: string; to: string; valued: boolean }): Promise<StockLedgerResult> {
  if (q.from > q.to) throw new HttpError(400, "The From date is after the To date.", "from");
  const movs = await loadMovements(tx, { companyId: q.companyId, branchId: q.branchId, asOf: q.to, openingAsOf: q.from, withCost: q.valued });
  const cost = q.valued ? await loadCostInfo(tx, q.companyId) : null;

  const byProduct = new Map<number, Mov[]>();
  for (const m of movs) (byProduct.get(m.productId) ?? byProduct.set(m.productId, []).get(m.productId)!).push(m);

  const P = S.product;
  const products = new Map((await tx.select({ id: P.id, code: P.code, description: P.description, unit: S.productUnit.code, group: S.productGroup.name, subGroup: S.productSubGroup.name, category: S.stockCategory.name })
    .from(P).innerJoin(S.stockDetail, eq(S.stockDetail.productId, P.id)).innerJoin(S.productUnit, eq(S.productUnit.id, S.stockDetail.baseUnitId))
    .innerJoin(S.productSubGroup, eq(S.productSubGroup.id, P.productSubGroupId)).innerJoin(S.productGroup, eq(S.productGroup.id, S.productSubGroup.productGroupId))
    .leftJoin(S.stockCategory, eq(S.stockCategory.id, S.stockDetail.stockCategoryId)).where(eq(P.companyId, q.companyId))).map((r) => [r.id, r] as const));
  const locations = new Map((await tx.select({ id: S.location.id, name: S.location.name }).from(S.location).where(eq(S.location.companyId, q.companyId))).map((r) => [r.id, r.name] as const));

  const replays: { productId: number; replay: Replay }[] = [];
  let count = 0;
  for (const [productId, list] of byProduct) {
    if (!products.has(productId)) continue;
    const c = cost?.get(productId);
    const replay = replayProduct(list, q.from, cost ? { method: (c?.method ?? "WEIGHTED_AVERAGE") as CostMethod, standard: toMicro(c?.std ?? 0) } : null);
    count += replay.moves.length;
    if (count > MAX_LEDGER_ROWS) throw new HttpError(400, `This period has more than ${MAX_LEDGER_ROWS.toLocaleString()} stock movements. Choose a shorter period.`, "from");
    if (replay.moves.length || replay.openBuckets.length) replays.push({ productId, replay });
  }
  replays.sort((a, b) => products.get(a.productId)!.code.localeCompare(products.get(b.productId)!.code));

  const docs = await documentsOf(tx, replays.flatMap((r) => r.replay.moves.map((m) => m.mov)));
  const rows: StockLedgerRow[] = [];
  for (const { productId, replay } of replays) {
    const p = products.get(productId)!;
    const base = { productId, code: p.code, product: p.description, unit: p.unit, group: p.group, subGroup: p.subGroup, category: p.category ?? null };
    const place = (m: { locationId: number | null; batchNo: string | null }) => ({ locationId: m.locationId, location: m.locationId === null ? null : locations.get(m.locationId) ?? null, batchNo: m.batchNo });
    for (const b of replay.openBuckets) rows.push({
      ...base, ...place(b), key: `o:${productId}:${bucketKey(b)}`, kind: "OPENING", date: q.from, sourceType: "OPENING_BALANCE", docLabel: "Opening balance", docNo: "", docId: null, screen: null, party: "",
      qty: fmt(ZERO), openQty: fmt(b.qty), balanceQty: null, bucketQty: null,
      ...(q.valued ? { openValue: fmt(b.value, 2), value: fmt(ZERO, 2), balanceValue: null } : {}),
    });
    for (const x of replay.moves) {
      const m = x.mov;
      const doc = docs.get(`${m.st}:${m.sid}`);
      const opening = m.st === "OPENING_STOCK";
      rows.push({
        ...base, ...place(m), key: `m:${m.id}`, kind: "MOVEMENT", date: m.d, sourceType: m.st,
        docLabel: opening ? "Opening stock" : doc?.label ?? m.st, docNo: doc?.no ?? "", docId: opening ? null : doc ? m.sid : null, screen: doc?.screen ?? null, party: doc?.party ?? "",
        ...(m.st === "STOCK_ENTRY" ? { reason: doc?.reason ?? null, remarks: doc?.remarks ?? null } : {}),
        qty: fmt(m.qty), openQty: fmt(ZERO), balanceQty: fmt(x.balance), bucketQty: fmt(x.bucket),
        ...(q.valued ? {
          openValue: fmt(ZERO, 2), value: fmt(x.delta!, 2), balanceValue: fmt(x.after!, 2),
          rate: m.qty === ZERO ? null : fmt(div(x.delta!, m.qty), 6), balanceRate: x.balance > ZERO && x.after! > ZERO ? fmt(div(x.after!, x.balance), 6) : null,
          receiptCost: m.side && m.qty > ZERO && m.cost !== null ? fmt(m.cost, 6) : null, missingCost: m.side && m.qty > ZERO && m.cost === null,
        } : {}),
      });
    }
  }
  return { from: q.from, to: q.to, valued: q.valued, rows };
}
