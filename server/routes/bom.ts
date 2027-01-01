import { reportBranches } from "./_branches";
import { Router } from "express";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import { db } from "../db";
import * as S from "../db/schema";
import { setAuditContext } from "../db/audit";
import { HttpError, pgError, wrap } from "./_util";
import { actorOf, companyOf, idOf, pick, q, rows, whole } from "./_input";
import { bomVariance } from "../services/bomPlan";

// Bill of materials master: GET /products, GET /, GET /:id, POST /, PUT /:id, DELETE /:id
export const bomRouter = Router();
const B = S.bom, L = S.bomLine, P = S.product, U = S.productUnit, SD = S.stockDetail;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// only stock products can be made or used; each comes with the unit its quantities are kept in
const stockProducts = (x: Tx | typeof db, companyId: number) => x
  .select({ id: P.id, code: P.code, name: P.description, isActive: P.isActive, unitId: U.id, unitCode: U.code, decimals: U.decimalPlaces })
  .from(P).innerJoin(SD, eq(SD.productId, P.id)).innerJoin(U, eq(SD.baseUnitId, U.id))
  .where(and(eq(P.companyId, companyId), eq(P.type, "STOCK"))).orderBy(asc(P.code));

bomRouter.get("/products", wrap(async (req, res) => { res.json(await stockProducts(db, companyOf(req))); }));

bomRouter.get("/", wrap(async (req, res) => {
  res.json(await db.select({
    id: B.id, name: B.name, productId: B.productId, productCode: P.code, productName: P.description, outputQty: B.outputQty, unitCode: U.code,
    isDefault: B.isDefault, isActive: B.isActive, lineCount: sql<number>`(select count(*)::int from "BomLine" l where l."bomId" = "Bom".id)`,
  }).from(B).innerJoin(P, eq(P.id, B.productId)).innerJoin(U, eq(U.id, B.unitId))
    .where(eq(B.companyId, companyOf(req))).orderBy(asc(P.code), asc(B.name)));
}));

bomRouter.get("/variance", wrap(async (req, res) => {
  const date = (name: string) => {
    const v = q(req, name) ?? "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) throw new HttpError(400, `${name}: enter a date as YYYY-MM-DD.`, name);
    return v;
  };
  res.json(await bomVariance(companyOf(req), reportBranches(req), date("from"), date("to")));
}));

async function read(id: number, companyId: number) {
  const [head] = await db.select().from(B).where(and(eq(B.id, id), eq(B.companyId, companyId)));
  if (!head) throw new HttpError(404, "BOM not found in this company.");
  const lines = await db.select({ productId: L.productId, qty: L.qty }).from(L).where(eq(L.bomId, id)).orderBy(asc(L.lineNumber));
  return { ...head, lines };
}
bomRouter.get("/:id", wrap(async (req, res) => { res.json(await read(idOf(req), companyOf(req))); }));

function quantity(v: unknown, decimals: number, label: string, field: string) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0 || n >= 1e12) throw new HttpError(400, `${label}: enter a quantity above zero.`, field);
  if (Math.abs(Number(n.toFixed(decimals)) - n) > 1e-9) throw new HttpError(400, `${label}: at most ${decimals} decimal places for this unit.`, field);
  return n.toFixed(decimals);
}

async function save(body: any, companyId: number, userId: number | null, id: number | null) {
  const h = pick(body, { productId: "int", name: "str", outputQty: "num", isDefault: "bool", isActive: "bool", remarks: "str" }, "BOM");
  const lines = rows(body?.lines, { productId: "int", qty: "num" }, "lines", 500, "Line");
  const name = String(h.name ?? "").trim(), remarks = String(h.remarks ?? "").trim() || null, isActive = h.isActive !== false;
  if (!name || name.length > 100) throw new HttpError(400, "Name is required (100 characters at most).", "name");
  if (remarks && remarks.length > 1024) throw new HttpError(400, "Remarks: 1024 characters at most.", "remarks");
  if (!lines.length) throw new HttpError(400, "Add at least one material.", "lines");

  return db.transaction(async (tx) => {
    await setAuditContext(tx, { userId });
    let old: typeof B.$inferSelect | undefined;
    if (id !== null) {
      [old] = await tx.select().from(B).where(and(eq(B.id, id), eq(B.companyId, companyId))).for("update");
      if (!old) throw new HttpError(404, "BOM not found in this company.");
      const [used] = await tx.select({ id: S.stockEntry.id }).from(S.stockEntry).where(eq(S.stockEntry.bomId, id)).limit(1);
      if (used && old.productId !== Number(h.productId)) throw new HttpError(409, "This BOM is used on a stock issue, so its finished product cannot change.", "productId");
    }
    const prods = new Map((await stockProducts(tx, companyId)).map((p) => [p.id, p]));
    const made = prods.get(whole(h.productId, "productId"));
    if (!made) throw new HttpError(400, "Choose a stock product of this company.", "productId");
    const seen = new Set<number>();
    const detail = lines.map((l, i) => {
      const label = `Line ${i + 1}`, p = prods.get(l.productId);
      if (!p) throw new HttpError(400, `${label}: choose a stock product.`, "lines");
      if (p.id === made.id) throw new HttpError(400, `${label}: a product cannot be a material of itself.`, "lines");
      if (seen.has(p.id)) throw new HttpError(400, `${label}: ${p.code} is already on this BOM.`, "lines");
      seen.add(p.id);
      return { lineNumber: i + 1, productId: p.id, unitId: p.unitId, qty: quantity(l.qty, p.decimals, label, "lines") };
    });

    // one writer at a time per product, so two saves cannot both become the default
    await tx.execute(sql`select 1 from "Product" where id = ${made.id} for update`);
    const others = and(eq(B.productId, made.id), id === null ? sql`true` : ne(B.id, id));
    const [hasDefault] = await tx.select({ id: B.id }).from(B).where(and(others, eq(B.isDefault, true)));
    const isDefault = isActive && (h.isDefault === true || !hasDefault);
    if (isDefault && hasDefault) await tx.update(B).set({ isDefault: false }).where(and(others, eq(B.isDefault, true)));

    const head = { productId: made.id, name, outputQty: quantity(h.outputQty, made.decimals, "Output quantity", "outputQty"), unitId: made.unitId, isDefault, isActive, remarks };
    let bomId = id;
    if (bomId === null) [{ id: bomId }] = await tx.insert(B).values({ ...head, companyId, createdBy: userId }).returning({ id: B.id });
    else {
      await tx.update(B).set(head).where(eq(B.id, bomId));
      await tx.delete(L).where(eq(L.bomId, bomId));
    }
    await tx.insert(L).values(detail.map((d) => ({ ...d, bomId: bomId! })));
    return bomId!;
  }).catch((e) => {
    if (pgError(e)?.code === "23505") throw new HttpError(409, "This product already has a BOM with that name.", "name");
    throw e;
  });
}

bomRouter.post("/", wrap(async (req, res) => {
  const companyId = whole(req.body?.companyId, "companyId");
  const id = await save(req.body, companyId, (await actorOf(req)).userId ?? null, null);
  res.status(201).json(await read(id, companyId));
}));
bomRouter.put("/:id", wrap(async (req, res) => {
  const companyId = companyOf(req);
  const id = await save(req.body, companyId, (await actorOf(req)).userId ?? null, idOf(req));
  res.json(await read(id, companyId));
}));
bomRouter.delete("/:id", wrap(async (req, res) => {
  const id = idOf(req), companyId = companyOf(req), { userId } = await actorOf(req);
  await db.transaction(async (tx) => {
    await setAuditContext(tx, { userId });
    const gone = await tx.delete(B).where(and(eq(B.id, id), eq(B.companyId, companyId))).returning({ id: B.id });
    if (!gone.length) throw new HttpError(404, "BOM not found in this company.");
  }).catch((e) => {
    if (pgError(e)?.code === "23503") throw new HttpError(409, "This BOM is used on a stock issue. Make it inactive instead.");
    throw e;
  });
  res.json({ ok: true });
}));
