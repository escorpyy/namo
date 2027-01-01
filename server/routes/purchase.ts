import { reportBranches } from "./_branches";
import { Router, type Request } from "express";
import { and, eq } from "drizzle-orm";
import { db } from "../db";
import * as S from "../db/schema";
import * as P from "../services/purchase";
import { HttpError, wrap } from "./_util";
import { whole, optWhole, q, companyOf, idOf, lockOverrideOf, acknowledgedOf, actorOf, pick, rows, type Kind } from "./_input";

// Purchase documents over HTTP: Order -> Challan -> Bill. These routes only check what the HTTP layer must (ids are whole numbers,
// the document belongs to the company in the URL, field types are what the service expects) and then call the service layer, which
// owns every business rule (pricing, quantity limits, posting, reversal). Nothing is calculated here.
//
//   GET    /api/purchase/lookups?companyId=
//   GET    /api/purchase/product-history?companyId=&productId=[&limit=]   latest posted purchases of one product
//   GET    /api/purchase/{orders|challans|bills}?companyId=&branchId=&fiscalYear=&status=&vendorGLId=&search=&limit=
//   GET    /api/purchase/{orders|challans|bills}/:id?companyId=
//   POST   /api/purchase/{orders|challans|bills}                 body: companyId, branchId, ...fields, lines, terms
//   PUT    /api/purchase/{orders|challans|bills}/:id?companyId=  a draft only; company and branch cannot change
//   DELETE /api/purchase/{orders|challans|bills}/:id?companyId=  a draft only
//   POST   /api/purchase/orders/:id/{approve|close|cancel}   POST /api/purchase/challans/:id/confirm
//   POST   /api/purchase/bills/:id/{post|reverse}            GET  /api/purchase/bills/from-challan/:challanId?companyId=
//
// A bill body with `mainBillId` (an "additional bill") is refused with 400: use a cost assessment or a linked service bill instead.
//
// Bill writes (create, edit, delete, post, reverse) are refused with 409 and code PERIOD_LOCKED when the document is dated on or before the
// company lock date (ERP-025, GET/PUT /api/period-lock). The body may carry `lockOverride: { password, reason }` to override that for this one
// request: 403 LOCK_PASSWORD_WRONG for a wrong password, 400 for a missing reason. Orders and challans are not covered by the lock.
//
// Every write answers { result, document }: what the service returned, and the whole document as it now stands.
// There is no login yet (ERP-002): the acting user comes from `userId` (body or query) and must be an active user; none = recorded as nobody.

export const purchaseRouter = Router();

// ---------- input helpers ----------
const MAX_LINES = 500, MAX_TERMS = 100;


const LINE = { productId: "int", altQty: "num", altUnitId: "int", qty: "num", unitId: "int", rate: "num" } as const satisfies Record<string, Kind>;
const TRACK = { locationId: "int", batchNo: "str", manufactureDate: "date", expiryDate: "date" } as const satisfies Record<string, Kind>;
const TERM = { termId: "int", lineNumber: "int", calcType: ["PERCENT", "AMOUNT"], rate: "num", inputAmount: "num", isOverridden: "bool", overrideAmount: "num" } as const satisfies Record<string, Kind>;
const HEAD = { fiscalYear: "str", numberSeriesId: "int", vendorGLId: "int", subLedgerId: "int", agentId: "int", remarks: "str" } as const satisfies Record<string, Kind>;
const IMPORT: Record<string, Kind> = {
  customsDeclarationNo: "str", customsDeclarationDate: "date", customsOffice: "str", countryOfOrigin: "str", lcNo: "str", lcDate: "date", lcBankName: "str",
  transportMode: ["ROAD", "AIR", "RAIL", "OTHER"], blAwbNo: "str", blAwbDate: "date", transporterName: "str", vehicleNo: "str", lrNo: "str", lrDate: "date", importPermitNo: "str", importPermitDate: "date",
  currencyCode: "str", exchangeRate: "num", foreignInvoiceAmount: "num",
};

const filterDate = (req: Request, key: "from" | "to") => {
  const value = q(req, key);
  if (!value) return undefined;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new HttpError(400, `${key === "from" ? "Start" : "End"} date must be a valid date in YYYY-MM-DD format.`, key);
  }
  return value;
};
const filterOffset = (req: Request) => {
  const value = q(req, "offset");
  if (!value) return undefined;
  if (!/^\d{1,9}$/.test(value) || Number(value) > 2_000_000_000) throw new HttpError(400, "offset must be a non-negative whole number.", "offset");
  return Number(value);
};

const filterOf = (req: Request): P.DocListFilter => {
  const from = filterDate(req, "from"), to = filterDate(req, "to");
  if (from && to && from > to) throw new HttpError(400, "Start date must be on or before end date.", "from");
  return {
    companyId: companyOf(req), branchId: reportBranches(req), vendorGLId: optWhole(q(req, "vendorGLId"), "vendorGLId"),
    subLedgerId: optWhole(q(req, "subLedgerId"), "subLedgerId"), agentId: optWhole(q(req, "agentId"), "agentId"),
    productId: optWhole(q(req, "productId"), "productId"), locationId: optWhole(q(req, "locationId"), "locationId"), termId: optWhole(q(req, "termId"), "termId"),
    from, to, purchaseType: q(req, "purchaseType"), invoiceType: q(req, "invoiceType"),
    fiscalYear: q(req, "fiscalYear")?.slice(0, 15), status: q(req, "status"), search: q(req, "search")?.slice(0, 60),
    limit: optWhole(q(req, "limit"), "limit"), offset: filterOffset(req),
  };
};

// The document must exist in the company named in the URL; a document of another company is "not found", never "forbidden".
async function owned(table: "order" | "challan" | "bill", id: number, companyId: number) {
  const T = table === "order" ? S.purchaseOrder : table === "challan" ? S.purchaseChallan : S.purchaseBill;
  const [r] = await db.select({ companyId: T.companyId, branchId: T.branchId }).from(T).where(and(eq(T.id, id), eq(T.companyId, companyId)));
  if (!r) throw new HttpError(404, `Purchase ${table} not found.`);
  return r;
}

// ---------- last purchases of one product (the stock panel of the bill screen) ----------
purchaseRouter.get("/product-history", wrap(async (req, res) => {
  res.json(await P.productPurchaseHistory(companyOf(req), whole(q(req, "productId"), "productId"), optWhole(q(req, "limit"), "limit")));
}));

// ---------- lookups ----------
purchaseRouter.get("/lookups", wrap(async (req, res) => {
  res.json(await P.purchaseLookups(companyOf(req)));
}));

// ===================================================================================================================
// ORDERS
// ===================================================================================================================
const ORDER_HEAD = { ...HEAD, orderNumber: "str", orderDate: "date", vendorRefNo: "str", vendorRefDate: "date", expectedDate: "date" } as const satisfies Record<string, Kind>;
const orderInput = (b: any, base: { companyId: number; branchId: number; id?: number }): P.PurchaseOrderInput => ({
  ...(pick(b, ORDER_HEAD, "Order") as any),
  lines: rows(b?.lines, { ...LINE, expectedDate: "date" }, "lines", MAX_LINES, "Line") as any,
  terms: rows(b?.terms, TERM, "terms", MAX_TERMS, "Term") as any,
  ...base,
});

purchaseRouter.get("/orders", wrap(async (req, res) => { res.json(await P.listPurchaseOrders(filterOf(req))); }));
purchaseRouter.get("/orders/:id", wrap(async (req, res) => { res.json(await P.getPurchaseOrder(idOf(req), companyOf(req))); }));

purchaseRouter.post("/orders", wrap(async (req, res) => {
  const companyId = whole(req.body?.companyId ?? q(req, "companyId"), "companyId"), branchId = whole(req.body?.branchId, "branchId");
  const result = await P.savePurchaseOrder(orderInput(req.body, { companyId, branchId }), await actorOf(req));
  res.status(201).json({ result, document: await P.getPurchaseOrder(result.id, companyId) });
}));
purchaseRouter.put("/orders/:id", wrap(async (req, res) => {
  const id = idOf(req), companyId = companyOf(req), o = await owned("order", id, companyId);
  const result = await P.savePurchaseOrder(orderInput(req.body, { companyId, branchId: o.branchId, id }), await actorOf(req));
  res.json({ result, document: await P.getPurchaseOrder(id, companyId) });
}));
purchaseRouter.delete("/orders/:id", wrap(async (req, res) => {
  const id = idOf(req); await owned("order", id, companyOf(req));
  res.json({ result: await P.deletePurchaseOrder(id, await actorOf(req)) });
}));
for (const [action, fn] of [["approve", P.approvePurchaseOrder], ["close", P.closePurchaseOrder], ["cancel", P.cancelPurchaseOrder]] as const) {
  purchaseRouter.post(`/orders/:id/${action}`, wrap(async (req, res) => {
    const id = idOf(req), companyId = companyOf(req); await owned("order", id, companyId);
    const result = await fn(id, await actorOf(req));
    res.json({ result, document: await P.getPurchaseOrder(id, companyId) });
  }));
}

// ===================================================================================================================
// CHALLANS
// ===================================================================================================================
const CHALLAN_HEAD = {
  ...HEAD, challanNumber: "str", challanDate: "date", purchaseOrderId: "int", vendorChallanNo: "str", vendorChallanDate: "date",
  transporterName: "str", vehicleNo: "str", lrNo: "str", lrDate: "date",
} as const satisfies Record<string, Kind>;
const challanInput = (b: any, base: { companyId: number; branchId: number; id?: number }): P.PurchaseChallanInput => ({
  ...(pick(b, CHALLAN_HEAD, "Challan") as any),
  lines: rows(b?.lines, { ...LINE, ...TRACK, purchaseOrderLineId: "int" }, "lines", MAX_LINES, "Line") as any,
  ...base,
});

purchaseRouter.get("/challans", wrap(async (req, res) => { res.json(await P.listPurchaseChallans(filterOf(req))); }));
purchaseRouter.get("/challans/:id", wrap(async (req, res) => { res.json(await P.getPurchaseChallan(idOf(req), companyOf(req))); }));

purchaseRouter.post("/challans", wrap(async (req, res) => {
  const companyId = whole(req.body?.companyId ?? q(req, "companyId"), "companyId"), branchId = whole(req.body?.branchId, "branchId");
  const result = await P.savePurchaseChallan(challanInput(req.body, { companyId, branchId }), await actorOf(req), { acknowledge: acknowledgedOf(req) });
  res.status(201).json({ result, document: await P.getPurchaseChallan(result.id, companyId) });
}));
purchaseRouter.put("/challans/:id", wrap(async (req, res) => {
  const id = idOf(req), companyId = companyOf(req), c = await owned("challan", id, companyId);
  const result = await P.savePurchaseChallan(challanInput(req.body, { companyId, branchId: c.branchId, id }), await actorOf(req), { acknowledge: acknowledgedOf(req) });
  res.json({ result, document: await P.getPurchaseChallan(id, companyId) });
}));
purchaseRouter.delete("/challans/:id", wrap(async (req, res) => {
  const id = idOf(req); await owned("challan", id, companyOf(req));
  res.json({ result: await P.deletePurchaseChallan(id, await actorOf(req)) });
}));
purchaseRouter.post("/challans/:id/confirm", wrap(async (req, res) => {
  const id = idOf(req), companyId = companyOf(req); await owned("challan", id, companyId);
  const result = await P.confirmPurchaseChallan(id, await actorOf(req), { acknowledge: acknowledgedOf(req) });
  res.json({ result, document: await P.getPurchaseChallan(id, companyId) });
}));

// ===================================================================================================================
// BILLS
// ===================================================================================================================
const BILL_HEAD = {
  ...HEAD, invoiceNumber: "str", invoiceDate: "date", invoiceType: ["LOCAL", "IMPORT"],
  purchaseType: ["GOODS_PURCHASE_OTHERS", "GOODS_PURCHASE_CAPITAL", "SERVICE_PURCHASE_OTHERS", "SERVICE_PURCHASE_CAPITAL"],
  vendorInvoiceNo: "str", vendorInvoiceDate: "date", purchaseChallanId: "int", purchaseOrderId: "int", mainBillId: "int", importCostForBillId: "int",
  importCostAllocationBasis: ["VALUE", "QUANTITY"], importCostTreatment: ["CIF", "LANDED_ONLY"], dueDays: "int", dueDate: "date", tdsApplicable: "bool",
} as const satisfies Record<string, Kind>;
// Additional bills are retired. Customs, excise and similar charges are recorded with a cost assessment, and an agent's or freight company's
// invoice is a service bill linked to the goods bill (importCostForBillId). The service layer can still post and reverse any that already exist.
function refuseAdditionalBill(body: any) {
  const v = body?.mainBillId;
  if (v !== undefined && v !== null && v !== "") {
    throw new HttpError(400, "Additional bills are no longer entered. Record customs, excise and similar charges with a cost assessment, or enter the agent's or freight invoice as a service bill linked to the goods bill.", "mainBillId");
  }
}
const billInput = (b: any, base: { companyId: number; branchId: number; id?: number }): P.PurchaseBillInput => ({
  ...(pick(b, BILL_HEAD, "Bill") as any),
  lines: rows(b?.lines, { ...LINE, ...TRACK, challanLineId: "int", purchaseOrderLineId: "int", foreignRate: "num", foreignAmount: "num", basicAmount: "num" }, "lines", MAX_LINES, "Line") as any,
  terms: rows(b?.terms, TERM, "terms", MAX_TERMS, "Term") as any,
  importDetail: b?.importDetail == null ? null : (pick(b.importDetail, IMPORT, "Import detail") as any),
  ...base,
});

purchaseRouter.get("/bills", wrap(async (req, res) => { res.json(await P.listPurchaseBills(filterOf(req))); }));
purchaseRouter.get("/bills/register", wrap(async (req, res) => { res.json(await P.purchaseRegister(filterOf(req))); }));
// A starting point for a bill from a confirmed challan (nothing is saved). Declared before "/bills/:id" so "from-challan" is not read as an id.
purchaseRouter.get("/bills/from-challan/:challanId", wrap(async (req, res) => {
  const challanId = idOf(req, "challanId"); await owned("challan", challanId, companyOf(req));
  res.json(await P.billInputFromChallan(challanId));
}));
purchaseRouter.get("/bills/:id", wrap(async (req, res) => { res.json(await P.getPurchaseBill(idOf(req), companyOf(req))); }));

purchaseRouter.post("/bills", wrap(async (req, res) => {
  refuseAdditionalBill(req.body);
  const companyId = whole(req.body?.companyId ?? q(req, "companyId"), "companyId"), branchId = whole(req.body?.branchId, "branchId");
  const result = await P.savePurchaseBill(billInput(req.body, { companyId, branchId }), await actorOf(req), { lockOverride: lockOverrideOf(req), acknowledge: acknowledgedOf(req) });
  res.status(201).json({ result, document: await P.getPurchaseBill(result.id, companyId) });
}));
purchaseRouter.put("/bills/:id", wrap(async (req, res) => {
  refuseAdditionalBill(req.body);
  const id = idOf(req), companyId = companyOf(req), b = await owned("bill", id, companyId);
  const result = await P.savePurchaseBill(billInput(req.body, { companyId, branchId: b.branchId, id }), await actorOf(req), { lockOverride: lockOverrideOf(req), acknowledge: acknowledgedOf(req) });
  res.json({ result, document: await P.getPurchaseBill(id, companyId) });
}));
purchaseRouter.delete("/bills/:id", wrap(async (req, res) => {
  const id = idOf(req); await owned("bill", id, companyOf(req));
  res.json({ result: await P.deletePurchaseBill(id, await actorOf(req), { lockOverride: lockOverrideOf(req) }) });
}));
purchaseRouter.post("/bills/:id/post", wrap(async (req, res) => {
  const id = idOf(req), companyId = companyOf(req); await owned("bill", id, companyId);
  const result = await P.postPurchaseBill(id, await actorOf(req), { lockOverride: lockOverrideOf(req) });
  res.json({ result, document: await P.getPurchaseBill(id, companyId) });
}));
// Goods sent back to the vendor from a posted bill (a debit note). It posts at once.
purchaseRouter.post("/bills/:id/return", wrap(async (req, res) => {
  const id = idOf(req), companyId = companyOf(req); await owned("bill", id, companyId);
  const o = pick(req.body ?? {}, { returnDate: "date", reason: "str", debitNoteNo: "str" }, "Return");
  const lines = rows(req.body?.lines, { billLineId: "int", qty: "num" }, "lines", MAX_LINES, "Line") as { billLineId: number; qty: number | string }[];
  const result = await P.createPurchaseReturn({ companyId, billId: id, returnDate: o.returnDate || undefined, reason: o.reason?.trim() || undefined, debitNoteNo: o.debitNoteNo?.trim() || null, lines }, await actorOf(req), { lockOverride: lockOverrideOf(req), acknowledge: acknowledgedOf(req) });
  res.status(201).json({ result, document: await P.getPurchaseBill(id, companyId) });
}));
// Correct a posted bill: reverse it and get a draft copy to fix and post.
purchaseRouter.post("/bills/:id/reverse-and-copy", wrap(async (req, res) => {
  const id = idOf(req), companyId = companyOf(req); await owned("bill", id, companyId);
  const o = pick(req.body ?? {}, { date: "date", reason: "str" }, "Reversal");
  const result = await P.reverseAndCopyPurchaseBill(id, companyId, await actorOf(req), { date: o.date || undefined, reason: o.reason?.trim() || undefined, lockOverride: lockOverrideOf(req) });
  res.status(201).json({ result, document: await P.getPurchaseBill(result.draft.id, companyId) });
}));
purchaseRouter.post("/bills/:id/reverse", wrap(async (req, res) => {
  const id = idOf(req), companyId = companyOf(req); await owned("bill", id, companyId);
  const o = pick(req.body ?? {}, { date: "date", reason: "str" }, "Reversal");
  const result = await P.reversePurchaseBill(id, await actorOf(req), { date: o.date || undefined, reason: o.reason?.trim() || undefined, lockOverride: lockOverrideOf(req) });
  res.json({ result, document: await P.getPurchaseBill(id, companyId) });
}));

// ===================================================================================================================
// COST ASSESSMENTS, local or import (vendor-less charges such as customs duty: they post Dr own ledger / Cr against ledger and feed landed cost)
// ===================================================================================================================
const ASSESSMENT_TERM = {
  termId: "int", calcType: ["PERCENT", "AMOUNT"], rate: "num", inputAmount: "num", isOverridden: "bool", overrideAmount: "num",
  allocationBasis: ["VALUE", "QUANTITY"], capitalizable: "bool", againstLedgerId: "int", againstSubLedgerId: "int", allocationMode: ["AUTO", "MANUAL"], inVatBase: "bool",
} as const satisfies Record<string, Kind>;
const MANUAL_AMOUNT = { purchaseBillLineId: "int", amount: "num" } as const satisfies Record<string, Kind>;
// Charge rows plus, for a charge split by hand, the product-wise amounts (a nested list that pick() alone would drop).
const assessmentTerms = (v: unknown) => rows(v, ASSESSMENT_TERM, "terms", MAX_TERMS, "Charge").map((t, i) => ({
  ...t, manualAmounts: rows((v as any[])[i]?.manualAmounts, MANUAL_AMOUNT, "manualAmounts", 500, "Product-wise amount") }));
const ASSESSMENT_HEAD = { fiscalYear: "str", importBillId: "int", assessmentDate: "date", referenceNo: "str", remarks: "str" } as const satisfies Record<string, Kind>;
const assessmentInput = (b: any, base: { companyId: number; branchId: number; id?: number }): P.AssessmentInput => ({
  ...(pick(b, ASSESSMENT_HEAD, "Import assessment") as any),
  terms: assessmentTerms(b?.terms) as any,
  exemptLineIds: b?.exemptLineIds, // checked by the service
  ...base,
});
purchaseRouter.get("/import-assessments/eligible-imports", wrap(async (req, res) => {
  res.json(await P.eligibleImportBills({ companyId: companyOf(req), branchId: whole(q(req, "branchId"), "branchId"), fiscalYear: String(q(req, "fiscalYear") ?? "").slice(0, 15) }));
}));
purchaseRouter.post("/import-assessments/preview", wrap(async (req, res) => {
  const companyId = whole(req.body?.companyId, "companyId"), branchId = whole(req.body?.branchId, "branchId"), importBillId = whole(req.body?.importBillId, "importBillId");
  const terms = assessmentTerms(req.body?.terms);
  res.json(await P.previewImportAssessment({ companyId, branchId, importBillId, terms: terms as any, exemptLineIds: req.body?.exemptLineIds }));
}));
purchaseRouter.get("/import-assessments", wrap(async (req, res) => {
  res.json(await P.listImportAssessments({ companyId: companyOf(req), branchId: whole(q(req, "branchId"), "branchId"), fiscalYear: String(q(req, "fiscalYear") ?? "").slice(0, 15), status: q(req, "status"), search: q(req, "search") }));
}));
purchaseRouter.get("/import-assessments/:id", wrap(async (req, res) => { res.json(await P.getImportAssessment(idOf(req), companyOf(req))); }));
purchaseRouter.post("/import-assessments", wrap(async (req, res) => {
  const companyId = whole(req.body?.companyId, "companyId"), branchId = whole(req.body?.branchId, "branchId");
  const result = await P.createImportAssessment(assessmentInput(req.body, { companyId, branchId }), await actorOf(req), { lockOverride: lockOverrideOf(req) });
  res.status(201).json({ result, ...(await P.getImportAssessment(result.id, companyId)) });
}));
purchaseRouter.put("/import-assessments/:id", wrap(async (req, res) => {
  const id = idOf(req), companyId = companyOf(req), body = assessmentInput(req.body, { companyId, branchId: whole(req.body?.branchId, "branchId") });
  const result = await P.updateImportAssessment(id, companyId, body, await actorOf(req), { lockOverride: lockOverrideOf(req) });
  res.json({ result, ...(await P.getImportAssessment(id, companyId)) });
}));
purchaseRouter.delete("/import-assessments/:id", wrap(async (req, res) => {
  res.json({ result: await P.deleteImportAssessment(idOf(req), companyOf(req), await actorOf(req), { lockOverride: lockOverrideOf(req) }) });
}));
purchaseRouter.post("/import-assessments/:id/apply", wrap(async (req, res) => {
  const id = idOf(req), companyId = companyOf(req);
  const result = await P.applyImportAssessment(id, companyId, await actorOf(req), { lockOverride: lockOverrideOf(req) });
  res.json({ result, ...(await P.getImportAssessment(id, companyId)) });
}));
purchaseRouter.post("/import-assessments/:id/reverse", wrap(async (req, res) => {
  const id = idOf(req), companyId = companyOf(req), body = pick(req.body ?? {}, { reason: "str", date: "date" }, "Reversal"), reason = body.reason?.trim();
  const result = await P.reverseImportAssessment(id, companyId, { ...(await actorOf(req)), reason }, { lockOverride: lockOverrideOf(req), date: body.date as any });
  res.json({ result, ...(await P.getImportAssessment(id, companyId)) });
}));
