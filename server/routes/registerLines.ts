import { reportBranches } from "./_branches";
import { Router } from "express";
import { sql, type SQL } from "drizzle-orm";
import { db } from "../db";
import { HttpError, wrap } from "./_util";
import { companyOf, q, whole } from "./_input";

// Product lines of the documents a register page is showing, so a register can open them under each document.
// Read-only, and limited to the caller's company and branch.
const SOURCES: Record<string, { header: string; line: string; fk: string }> = {
  SALES_INVOICE: { header: "SalesInvoice", line: "SalesInvoiceLine", fk: "salesInvoiceId" },
  PURCHASE_BILL: { header: "PurchaseBill", line: "PurchaseBillLine", fk: "purchaseBillId" },
  RETURN_NOTE: { header: "ReturnNote", line: "ReturnNoteLine", fk: "returnNoteId" },
};

export const registerLinesRouter = Router();
registerLinesRouter.get("/", wrap(async (req, res) => {
  const source = SOURCES[q(req, "source") ?? ""];
  if (!source) throw new HttpError(400, "Unknown document source.", "source");
  const ids = (q(req, "ids") ?? "").split(",").filter(Boolean).map((v) => whole(v, "ids"));
  if (ids.length > 500) throw new HttpError(400, "Too many documents in one request.", "ids");
  if (!ids.length) return void res.json({});
  const companyId = companyOf(req), branchId = reportBranches(req);
  const name = (value: string): SQL => sql.identifier(value) as unknown as SQL;
  const rows = (await db.execute(sql`
    select l.${name(source.fk)} as "documentId", p.code, p.description, l.qty::text as qty, u.code as unit, l.rate::text as rate, l."basicAmount"::text as amount
    from ${name(source.line)} l
    join ${name(source.header)} h on h.id = l.${name(source.fk)}
    join "Product" p on p.id = l."productId"
    join "ProductUnit" u on u.id = l."unitId"
    where h."companyId" = ${companyId} ${branchId === undefined ? sql`` : sql`and h."branchId" in (${sql.join([branchId].flat().map((b) => sql`${b}`), sql`, `)})`} and h.id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})
    order by l.${name(source.fk)}, l."lineNumber"`)) as any[];
  const byDocument: Record<string, unknown[]> = {};
  for (const { documentId, ...line } of rows) (byDocument[documentId] ??= []).push(line);
  res.json(byDocument);
}));
