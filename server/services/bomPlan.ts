import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import * as S from "../db/schema";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Material quantities a BOM asks for to make `make` units, rounded up to each unit's decimals (the same rule as "Load from BOM").
export async function bomPlan(tx: Tx, bomId: number, make: string | number) {
  const [head] = await tx.select({ out: S.bom.outputQty }).from(S.bom).where(eq(S.bom.id, bomId));
  const lines = await tx.select({ productId: S.bomLine.productId, qty: S.bomLine.qty, decimals: S.productUnit.decimalPlaces })
    .from(S.bomLine).innerJoin(S.productUnit, eq(S.productUnit.id, S.bomLine.unitId)).where(eq(S.bomLine.bomId, bomId)).orderBy(asc(S.bomLine.lineNumber));
  return lines.map((l) => {
    const scale = 10 ** l.decimals;
    return { productId: l.productId, qty: (Math.ceil((Number(l.qty) * Number(make) / Number(head.out)) * scale - 1e-6) / scale).toFixed(l.decimals) };
  });
}

// One row per material per production run: a confirmed, not reversed issue loaded from a BOM. Actual = issued less returned.
export async function bomVariance(companyId: number, branchId: number | number[] | undefined, from: string, to: string) {
  const E = S.stockEntry, L = S.stockEntryLine;
  const stands = and(eq(E.companyId, companyId), branchId === undefined ? undefined : inArray(E.branchId, [branchId].flat()), eq(E.isConfirmed, true), sql`${E.reversedAt} is null`);
  const issues = await db.select({ id: E.id, entryNumber: E.entryNumber, entryDate: E.entryDate, bomQty: E.bomQty, plan: E.bomPlan, bomId: E.bomId, bomName: S.bom.name, productId: S.bom.productId })
    .from(E).innerJoin(S.bom, eq(S.bom.id, E.bomId))
    .where(and(stands, eq(E.entryType, "ISSUE"), sql`${E.entryDate} between ${from} and ${to}`)).orderBy(asc(E.entryDate), asc(E.id));
  if (!issues.length) return [];
  const ids = issues.map((i) => i.id);
  // returns and receipts count whenever they are dated
  const children = await db.select({ id: E.id, type: E.entryType, issueId: E.issueEntryId }).from(E).where(and(stands, inArray(E.issueEntryId, ids)));
  const lines = await db.select().from(L).where(inArray(L.stockEntryId, [...ids, ...children.map((c) => c.id)]));
  const products = new Map((await db.select({ id: S.product.id, code: S.product.code, name: S.product.description, unit: S.productUnit.code })
    .from(S.product).innerJoin(S.stockDetail, eq(S.stockDetail.productId, S.product.id)).innerJoin(S.productUnit, eq(S.productUnit.id, S.stockDetail.baseUnitId))
    .where(eq(S.product.companyId, companyId))).map((p) => [p.id, p]));
  const round = (n: number) => Number(n.toFixed(6));

  // issues saved before the plan was stored are compared with the BOM as it is now
  for (const i of issues) i.plan ??= await db.transaction((tx) => bomPlan(tx, i.bomId!, i.bomQty!));

  return issues.flatMap((i) => {
    const mats = new Map<number, { planned: number; actual: number; rate: number | null }>();
    const of = (productId: number) => mats.get(productId) ?? mats.set(productId, { planned: 0, actual: 0, rate: null }).get(productId)!;
    for (const p of i.plan ?? []) of(p.productId).planned += Number(p.qty);
    for (const l of lines.filter((x) => x.stockEntryId === i.id)) {
      const m = of(l.productId);
      m.actual += Number(l.qty);
      if (l.consumedRate !== null) m.rate = Number(l.consumedRate);
    }
    let made: number | null = null;
    for (const c of children) {
      if (c.issueId !== i.id) continue;
      const own = lines.filter((x) => x.stockEntryId === c.id);
      if (c.type === "ISSUE_RETURN") for (const l of own) of(l.productId).actual -= Number(l.qty);
      else if (c.type === "FINISHED_GOODS") made = own.filter((l) => l.productId === i.productId).reduce((a, l) => a + Number(l.qty), 0);
    }
    const product = products.get(i.productId);
    return [...mats].map(([productId, m]) => {
      const difference = round(m.actual - m.planned);
      return {
        issueId: i.id, issueNumber: i.entryNumber, date: i.entryDate.toISOString().slice(0, 10), bomName: i.bomName,
        productCode: product?.code ?? "", productName: product?.name ?? "", toMake: Number(i.bomQty), made: made === null ? null : round(made),
        materialId: productId, materialCode: products.get(productId)?.code ?? "", materialName: products.get(productId)?.name ?? "", unit: products.get(productId)?.unit ?? "",
        planned: round(m.planned), actual: round(m.actual), difference, value: m.rate === null ? null : Number((difference * m.rate).toFixed(2)),
      };
    });
  });
}
