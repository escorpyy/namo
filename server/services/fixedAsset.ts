import { and, asc, desc, eq, sql, inArray } from "drizzle-orm";
import { db } from "../db";
import * as S from "../db/schema";
import { HttpError } from "../routes/_util";
import { adToBs } from "../../src/lib/nepaliDate";
import { toCents } from "../../shared/decimal";
import { formatPaise } from "../../shared/cashBankVoucher";
import { POOLS, accumulatedAt, fyLabel, fyMonth, fyOf, intangibleYear, parseBs, poolYears, FY_MONTHS, type BookAsset, type BsDate, type Pool, type PoolYearInput, type TaxAsset } from "../../shared/depreciation";
import { type Actor, type Tx, assertBranch, inActorTx, parseDate } from "./purchase/common";
import { postJournalVoucher, reverseJournalVoucher, saveJournalVoucher } from "./journalVoucher";

// The Fixed Asset Register: assets, their book depreciation (posted as journal vouchers) and the income tax pools.

export type AssetInput = {
  companyId: number; branchId: number; name: string; pool: Pool; productId: number | null; purchaseBillLineId: number | null;
  acquiredDate: string; startDate: string; cost: string; salvage: string; method: "STRAIGHT_LINE" | "WRITTEN_DOWN_VALUE";
  lifeMonths: number | null; ratePercent: string | null; priorAccumulated: string; inTaxOpening: boolean;
  assetGLId: number; accumulatedGLId: number; expenseGLId: number; remarks: string;
  units: string; split: boolean; // only when registering from a purchase bill line
};

type Asset = typeof S.fixedAsset.$inferSelect;
const paise = (v: string | null | undefined) => toCents(v ?? "0");
const rs = (v: bigint) => formatPaise(v);

function bsOf(ad: string, field: string): BsDate {
  const bs = adToBs(ad);
  if (!bs) throw new HttpError(400, "That date is outside the Nepali calendar this app knows.", field);
  return parseBs(bs);
}
const day = (v: string, field: string) => parseDate(v, field).toISOString().slice(0, 10);

const bookOf = (a: Asset): BookAsset => ({
  cost: paise(a.cost), salvage: paise(a.salvage), method: a.method as BookAsset["method"], lifeMonths: a.lifeMonths,
  ratePercent: a.ratePercent === null ? null : Number(a.ratePercent), start: bsOf(a.startDate, "startDate"),
  priorAccumulated: paise(a.priorAccumulated), disposed: a.disposedDate ? bsOf(a.disposedDate, "disposedDate") : null,
});
const taxOf = (a: Asset): TaxAsset => ({
  id: a.id, pool: a.pool as Pool, cost: paise(a.cost), acquired: bsOf(a.acquiredDate, "acquiredDate"),
  disposed: a.disposedDate ? bsOf(a.disposedDate, "disposedDate") : null, proceeds: paise(a.proceeds), lifeMonths: a.lifeMonths,
  priorAccumulated: paise(a.priorAccumulated), fromOpening: a.inTaxOpening,
});

// one change to a company's register at a time, so two people cannot post the same month twice
const lockRegister = (tx: Tx, companyId: number) => tx.execute(sql`select pg_advisory_xact_lock(hashtext('fixed-asset-register'), ${companyId})`);

/** Depreciation posted by runs that have not been reversed, per asset, and the latest month each asset was posted to. */
async function postedOf(tx: Pick<Tx, "execute">, companyId: number) {
  const rows = await tx.execute(sql`select l."assetId" as id, sum(l.amount)::text as amount, max(r.fy * 12 + r.month - 1) as upto
    from "DepreciationRunLine" l join "DepreciationRun" r on r.id = l."runId"
    where r."companyId" = ${companyId} and r."reversalVoucherId" is null group by l."assetId"`) as unknown as { id: number; amount: string; upto: number }[];
  return new Map(rows.map((r) => [Number(r.id), { amount: paise(r.amount), upto: Number(r.upto) }]));
}

export async function listAssets(companyId: number, branchId: number | number[] | undefined, fy: number, month: number) {
  if (typeof branchId === "number") await assertBranch(db as any, companyId, branchId);
  const inScope = (column: typeof S.fixedAsset.branchId | typeof S.depreciationRun.branchId) => (branchId === undefined ? undefined : inArray(column, [branchId].flat()));
  const names = new Map((await db.select({ id: S.branch.id, name: S.branch.name }).from(S.branch).where(eq(S.branch.companyId, companyId))).map((b) => [b.id, b.name]));
  const [assets, posted, runs] = await Promise.all([
    db.select().from(S.fixedAsset).where(and(eq(S.fixedAsset.companyId, companyId), inScope(S.fixedAsset.branchId))).orderBy(asc(S.fixedAsset.code)),
    postedOf(db as any, companyId),
    db.select({
      id: S.depreciationRun.id, fy: S.depreciationRun.fy, month: S.depreciationRun.month, amount: S.depreciationRun.amount,
      voucherNumber: S.journalVoucher.voucherNumber, voucherDate: S.journalVoucher.voucherDate, reversalVoucherId: S.depreciationRun.reversalVoucherId,
    }).from(S.depreciationRun).innerJoin(S.journalVoucher, eq(S.journalVoucher.id, S.depreciationRun.voucherId))
      .where(and(eq(S.depreciationRun.companyId, companyId), inScope(S.depreciationRun.branchId))).orderBy(desc(S.depreciationRun.id)),
  ]);
  const rows = assets.map((a) => {
    const book = bookOf(a);
    const start = accumulatedAt(book, fy - 1, 12), end = accumulatedAt(book, fy, 12), upto = accumulatedAt(book, fy, month);
    const done = book.priorAccumulated + (posted.get(a.id)?.amount ?? 0n);
    return {
      ...a, branchName: names.get(a.branchId) ?? "", cost: rs(book.cost), salvage: rs(paise(a.salvage)), priorAccumulated: rs(book.priorAccumulated), proceeds: rs(paise(a.proceeds)),
      openingAccumulated: rs(start), yearDepreciation: rs(end - start), closingValue: rs(book.cost - end),
      posted: rs(done), due: rs(upto > done ? upto - done : 0n), hasPostings: !!posted.get(a.id)?.amount,
    };
  });
  return {
    rows,
    runs: runs.map((r) => ({ ...r, amount: rs(paise(r.amount)), voucherDate: r.voucherDate.toISOString().slice(0, 10), reversed: r.reversalVoucherId !== null })),
  };
}

/**
 * Capital goods on posted purchase bills with units still to register. The cost offered is calculated live from the basic line amount,
 * every standing additive/deductive line or header-term allocation, import-assessment allocations, and linked service bills; `outside`
 * is the part of it the bills did not put on the Asset GL.
 */
async function openBillLines(q: Pick<Tx, "execute">, companyId: number) {
  const standing = (v: string) => sql.raw(`${v}."isPosted" and not exists (select 1 from "PurchaseBill" r where r."reversalOfId" = ${v}.id and r."isPosted")`);
  const found = await q.execute(sql`
    select l.id, l."productId", p.description as name, b."invoiceNumber" as bill, b."invoiceDate"::date::text as date, b."branchId",
      l.qty::text as qty, l."basicAmount"::text as basic,
      (l."basicAmount"
       + coalesce((select sum(case when t.nature = 'ADDITIVE' then al."allocatedAmount" else -al."allocatedAmount" end)
          from "PurchaseDocumentTermAllocation" al
          join "PurchaseDocumentTerm" t on t.id = al."documentTermId" and t."documentType" = 'PURCHASE_BILL'
          join "PurchaseBill" cb on cb.id = t."documentId"
         where al."documentLineId" = l.id and ${standing("cb")}), 0)
       + coalesce((select sum(aa."allocatedAmount")
          from "PurchaseImportAssessmentAllocation" aa
          join "PurchaseImportAssessment" ia on ia.id = aa."assessmentId"
         where aa."purchaseBillLineId" = l.id and ia."isPosted" and ia."reversedAt" is null), 0)
       + coalesce((select sum((sb."assetCapital"->'goods'->>l.id::text)::numeric)
          from "PurchaseBill" sb
         where sb."importCostForBillId" = b.id and ${standing("sb")}), 0))::text as landed,
      coalesce((select sum(rl.qty) from "PurchaseBillLine" rl join "PurchaseBill" rb on rb.id = rl."purchaseBillId" where rl."returnOfLineId" = l.id and ${standing("rb")}), 0)::text as returned,
      coalesce((select sum(coalesce(a."billQty", l.qty)) from "FixedAsset" a where a."purchaseBillLineId" = l.id), 0)::text as registered,
      coalesce((select sum(case when t.nature = 'ADDITIVE' then al."allocatedAmount" else -al."allocatedAmount" end)
         from "PurchaseDocumentTermAllocation" al join "PurchaseDocumentTerm" t on t.id = al."documentTermId" and t."documentType" = 'PURCHASE_BILL' and t."capitalisedAmount" <> 0
         join "PurchaseBill" cb on cb.id = t."documentId" where al."documentLineId" = l.id and ${standing("cb")}), 0)::text as capitalised,
      coalesce((select sum((sb."assetCapital"->'goods'->>l.id::text)::numeric) from "PurchaseBill" sb where sb."importCostForBillId" = b.id and ${standing("sb")}), 0)::text as service
    from "PurchaseBillLine" l join "PurchaseBill" b on b.id = l."purchaseBillId" join "Product" p on p.id = l."productId"
    where b."companyId" = ${companyId} and p.type = 'FIXED_ASSET' and b."returnOfBillId" is null and b."reversalOfId" is null and ${standing("b")}
    order by b."invoiceDate", l.id`) as unknown as Record<string, any>[];
  return found.flatMap((l) => {
    const qty = Number(l.qty), units = Math.round((qty - Number(l.returned) - Number(l.registered)) * 1e6) / 1e6;
    if (units <= 0) return [];
    const share = (v: bigint) => (v * BigInt(Math.round(units * 1e6))) / BigInt(Math.round(qty * 1e6));
    const cost = share(paise(l.landed)), ledger = share(paise(l.basic) + paise(l.capitalised) + paise(l.service));
    return [{ id: Number(l.id), productId: Number(l.productId), name: String(l.name), bill: String(l.bill), date: String(l.date), branchId: Number(l.branchId),
      units, amount: rs(cost), outside: rs(cost - ledger) }];
  });
}

export async function assetLookups(companyId: number) {
  const [ledgers, products, billLines] = await Promise.all([
    db.select({ id: S.generalLedger.id, code: S.generalLedger.code, name: S.generalLedger.name }).from(S.generalLedger)
      .where(and(eq(S.generalLedger.companyId, companyId), eq(S.generalLedger.isActive, true), eq(S.generalLedger.isCashOrBank, false), eq(S.generalLedger.requiresSubLedger, false)))
      .orderBy(asc(S.generalLedger.name)),
    db.select({
      id: S.product.id, name: S.product.description, assetGLId: S.fixedAssetDetail.assetGLId,
      accumulatedGLId: S.fixedAssetDetail.accumulatedDeprGLId, expenseGLId: S.fixedAssetDetail.depreciationExpenseGLId,
    }).from(S.fixedAssetDetail).innerJoin(S.product, eq(S.product.id, S.fixedAssetDetail.productId)).where(eq(S.product.companyId, companyId)),
    openBillLines(db as any, companyId),
  ]);
  return { ledgers, products, billLines };
}

async function assertLedgers(tx: Tx, companyId: number, ids: number[]) {
  for (const id of ids) {
    const [gl] = await tx.select().from(S.generalLedger).where(and(eq(S.generalLedger.id, id), eq(S.generalLedger.companyId, companyId)));
    if (!gl) throw new HttpError(404, "Ledger not found in this company.", "assetGLId");
    if (gl.isCashOrBank || gl.requiresSubLedger) throw new HttpError(409, `Ledger ${gl.code} cannot take depreciation: pick one without cash/bank or sub-ledgers.`, "assetGLId");
  }
}

// what a posted depreciation was worked out from
const LOCKED = ["cost", "salvage", "method", "lifeMonths", "ratePercent", "startDate", "priorAccumulated", "accumulatedGLId", "expenseGLId"] as const;

export function saveAsset(id: number | null, input: AssetInput, actor: Actor) {
  return inActorTx(actor, undefined, async (tx) => {
    await assertBranch(tx, input.companyId, input.branchId);
    await lockRegister(tx, input.companyId);
    const billLine = input.purchaseBillLineId
      ? (await openBillLines(tx, input.companyId)).find((l) => l.id === input.purchaseBillLineId) ?? null
      : null;
    if (input.purchaseBillLineId && !billLine) throw new HttpError(409, "That purchase line is already registered, returned or not posted.", "purchaseBillLineId");
    if (billLine && billLine.branchId !== input.branchId) throw new HttpError(400, "That purchase belongs to another branch.", "purchaseBillLineId");

    const billProduct = billLine
      ? (await tx.select({ assetGLId: S.fixedAssetDetail.assetGLId, accumulatedGLId: S.fixedAssetDetail.accumulatedDeprGLId, expenseGLId: S.fixedAssetDetail.depreciationExpenseGLId })
        .from(S.fixedAssetDetail).where(eq(S.fixedAssetDetail.productId, billLine.productId)))[0] ?? null
      : null;
    if (billLine && !billProduct) throw new HttpError(409, "The fixed-asset product on this bill has not been configured with its three depreciation ledgers.", "productId");

    const billUnits = billLine ? (input.units ? Number(input.units) : billLine.units) : 0;
    if (billLine && (!(billUnits > 0) || billUnits > billLine.units)) throw new HttpError(400, `Units must be above zero and at most ${billLine.units}.`, "units");
    const billShare = (amount: bigint) => billLine ? amount * BigInt(Math.round(billUnits * 1e6)) / BigInt(Math.round(billLine.units * 1e6)) : amount;
    const acquiredDate = day(billLine?.date ?? input.acquiredDate, "acquiredDate");
    const startDate = day(input.startDate || acquiredDate, "startDate");
    bsOf(acquiredDate, "acquiredDate"); bsOf(startDate, "startDate");
    if (startDate < acquiredDate) throw new HttpError(400, "An asset cannot be in use before it was acquired.", "startDate");
    const cost = billLine ? billShare(paise(billLine.amount)) : paise(input.cost);
    const salvage = paise(input.salvage), prior = paise(input.priorAccumulated);
    const name = billLine?.name ?? input.name;
    const productId = billLine?.productId ?? input.productId;
    const assetGLId = billProduct?.assetGLId ?? input.assetGLId;
    const accumulatedGLId = billProduct?.accumulatedGLId ?? input.accumulatedGLId;
    const expenseGLId = billProduct?.expenseGLId ?? input.expenseGLId;
    if (cost <= 0n) throw new HttpError(400, "Enter the cost.", "cost");
    if (salvage + prior > cost) throw new HttpError(400, "Salvage value and depreciation already charged cannot be more than the cost.", "salvage");
    const straight = input.method === "STRAIGHT_LINE";
    if ((straight || input.pool === "E") && !input.lifeMonths) throw new HttpError(400, "Enter the useful life.", "lifeMonths");
    if (!straight && !(Number(input.ratePercent) > 0 && Number(input.ratePercent) <= 100)) throw new HttpError(400, "Enter the written down value rate.", "ratePercent");
    await assertLedgers(tx, input.companyId, [assetGLId, accumulatedGLId, expenseGLId]);
    const values = {
      name, pool: input.pool, productId, purchaseBillLineId: input.purchaseBillLineId, acquiredDate, startDate,
      cost: rs(cost), salvage: rs(salvage), method: input.method, lifeMonths: input.lifeMonths,
      ratePercent: straight ? null : input.ratePercent, priorAccumulated: rs(prior), inTaxOpening: input.pool === "E" ? false : input.inTaxOpening,
      assetGLId, accumulatedGLId, expenseGLId, remarks: input.remarks,
    };
    if (id) {
      const old = await ownAsset(tx, id, input.companyId);
      if (old.branchId !== input.branchId) throw new HttpError(409, "An asset cannot move to another branch here.", "branchId");
      if ((await postedOf(tx, input.companyId)).get(id)?.amount) {
        const same = (k: (typeof LOCKED)[number]) => k === "cost" || k === "salvage" || k === "priorAccumulated" ? paise(old[k]) === paise(values[k])
          : k === "ratePercent" ? Number(old[k] ?? 0) === Number(values[k] ?? 0) : old[k] === values[k];
        if (!LOCKED.every(same)) throw new HttpError(409, "Depreciation is already posted for this asset. Reverse those runs before changing its cost, method, life or ledgers.");
      }
      await tx.update(S.fixedAsset).set({ ...values, purchaseBillLineId: old.purchaseBillLineId, updatedAt: new Date() }).where(eq(S.fixedAsset.id, id));
      return { id, code: old.code };
    }
    let pieces = [{ name: values.name, cost, salvage, billQty: null as string | null }];
    if (billLine) {
      // the bill is locked first, so it cannot be reversed or returned while its goods are being registered
      await tx.execute(sql`select b.id from "PurchaseBill" b join "PurchaseBillLine" l on l."purchaseBillId" = b.id where l.id = ${input.purchaseBillLineId} and b."companyId" = ${input.companyId} for update of b`);
      const line = billLine;
      const units = billUnits;
      pieces[0].billQty = String(units);
      if (input.split) {
        if (!Number.isInteger(units) || units < 2 || units > 200) throw new HttpError(400, "To make separate assets, the units must be a whole number from 2 to 200.", "units");
        if (prior > 0n) throw new HttpError(400, "A new purchase has no depreciation already charged.", "priorAccumulated");
        const n = BigInt(units), part = (v: bigint, k: number) => v / n + (k === units - 1 ? v % n : 0n);
        pieces = Array.from({ length: units }, (_, k) => ({ name: `${values.name.slice(0, 140)} (${k + 1}/${units})`, cost: part(cost, k), salvage: part(salvage, k), billQty: "1" }));
        if (pieces.some((x) => x.cost <= 0n)) throw new HttpError(400, "The cost is too small to split that many ways.", "units");
      }
    }
    const [last] = await tx.execute(sql`select coalesce(max(substring(code from '^FA-([0-9]+)$')::int), 0) as n from "FixedAsset" where "companyId" = ${input.companyId}`) as unknown as { n: number }[];
    const made: { id: number; code: string }[] = [];
    for (const [k, piece] of pieces.entries()) {
      const code = `FA-${String(Number(last.n) + 1 + k).padStart(4, "0")}`;
      const [row] = await tx.insert(S.fixedAsset).values({ ...values, name: piece.name, cost: rs(piece.cost), salvage: rs(piece.salvage), billQty: piece.billQty,
        code, companyId: input.companyId, branchId: input.branchId, createdBy: actor.userId }).returning({ id: S.fixedAsset.id });
      made.push({ id: row.id, code });
    }
    return { id: made[0].id, code: made.length > 1 ? `${made[0].code} to ${made[made.length - 1].code}` : made[0].code, ids: made.map((m) => m.id) };
  });
}

async function ownAsset(tx: Tx, id: number, companyId: number) {
  const [a] = await tx.select().from(S.fixedAsset).where(and(eq(S.fixedAsset.id, id), eq(S.fixedAsset.companyId, companyId))).for("update");
  if (!a) throw new HttpError(404, "Asset not found.");
  return a;
}

export function deleteAsset(id: number, companyId: number, actor: Actor) {
  return inActorTx(actor, undefined, async (tx) => {
    await lockRegister(tx, companyId);
    await ownAsset(tx, id, companyId);
    if ((await postedOf(tx, companyId)).get(id)?.amount) throw new HttpError(409, "Depreciation is posted for this asset. Reverse those runs first, or record a disposal.");
    await tx.delete(S.depreciationRunLine).where(eq(S.depreciationRunLine.assetId, id)); // lines of reversed runs only
    await tx.delete(S.fixedAsset).where(eq(S.fixedAsset.id, id));
    return { id };
  });
}

/** date "" takes the disposal back. */
export function disposeAsset(id: number, companyId: number, date: string, proceeds: string, actor: Actor) {
  return inActorTx(actor, undefined, async (tx) => {
    await lockRegister(tx, companyId);
    const a = await ownAsset(tx, id, companyId);
    if (!date) {
      await tx.update(S.fixedAsset).set({ disposedDate: null, proceeds: "0", updatedAt: new Date() }).where(eq(S.fixedAsset.id, id));
      return { id };
    }
    const on = day(date, "date"), bs = bsOf(on, "date");
    if (on < a.acquiredDate) throw new HttpError(400, "Disposal cannot be before the asset was acquired.", "date");
    const posted = (await postedOf(tx, companyId)).get(id);
    if (posted?.amount && posted.upto >= fyOf(bs) * 12 + fyMonth(bs) - 1) throw new HttpError(409, "Depreciation is posted for that month or later. Reverse those runs first.", "date");
    await tx.update(S.fixedAsset).set({ disposedDate: on, proceeds: rs(paise(proceeds)), updatedAt: new Date() }).where(eq(S.fixedAsset.id, id));
    return { id };
  });
}

/** Posts, as one journal voucher, what every asset of the branch still owes up to the end of that month. */
export function postDepreciation(o: { companyId: number; branchId: number; fy: number; month: number; date: string }, actor: Actor) {
  return inActorTx(actor, undefined, async (tx) => {
    await assertBranch(tx, o.companyId, o.branchId);
    await lockRegister(tx, o.companyId);
    const date = day(o.date, "date"), bs = bsOf(date, "date");
    if (fyOf(bs) !== o.fy || fyMonth(bs) < o.month) throw new HttpError(400, `Date the voucher in FY ${fyLabel(o.fy)}, in ${FY_MONTHS[o.month - 1]} or later.`, "date");
    const assets = await tx.select().from(S.fixedAsset).where(and(eq(S.fixedAsset.companyId, o.companyId), eq(S.fixedAsset.branchId, o.branchId))).orderBy(asc(S.fixedAsset.code));
    const posted = await postedOf(tx, o.companyId);
    const due: { asset: Asset; amount: bigint }[] = [];
    for (const asset of assets) {
      const book = bookOf(asset);
      const amount = accumulatedAt(book, o.fy, o.month) - book.priorAccumulated - (posted.get(asset.id)?.amount ?? 0n);
      if (amount > 0n) due.push({ asset, amount });
    }
    if (!due.length) throw new HttpError(409, `Nothing to post: depreciation up to ${FY_MONTHS[o.month - 1]} is already in the books.`);
    const debit = new Map<number, bigint>(), credit = new Map<number, bigint>();
    for (const { asset, amount } of due) {
      debit.set(asset.expenseGLId, (debit.get(asset.expenseGLId) ?? 0n) + amount);
      credit.set(asset.accumulatedGLId, (credit.get(asset.accumulatedGLId) ?? 0n) + amount);
    }
    const narration = `Depreciation up to ${FY_MONTHS[o.month - 1]}, FY ${fyLabel(o.fy)}`;
    const voucher = await saveJournalVoucher({
      companyId: o.companyId, branchId: o.branchId, voucherDate: date, remarks: narration,
      lines: [...[...debit].map(([generalLedgerId, v]) => ({ generalLedgerId, debit: rs(v), narration })),
        ...[...credit].map(([generalLedgerId, v]) => ({ generalLedgerId, credit: rs(v), narration }))],
    }, actor, { tx });
    await postJournalVoucher(voucher.id, o.companyId, actor, { tx });
    const total = due.reduce((n, d) => n + d.amount, 0n);
    const [run] = await tx.insert(S.depreciationRun).values({ companyId: o.companyId, branchId: o.branchId, fy: o.fy, month: o.month, voucherId: voucher.id, amount: rs(total), createdBy: actor.userId }).returning({ id: S.depreciationRun.id });
    await tx.insert(S.depreciationRunLine).values(due.map((d) => ({ runId: run.id, assetId: d.asset.id, amount: rs(d.amount) })));
    return { id: run.id, voucherNumber: voucher.voucherNumber, amount: rs(total), assets: due.length };
  });
}

export function reverseRun(id: number, companyId: number, actor: Actor) {
  return inActorTx(actor, undefined, async (tx) => {
    await lockRegister(tx, companyId);
    const [run] = await tx.select().from(S.depreciationRun).where(and(eq(S.depreciationRun.id, id), eq(S.depreciationRun.companyId, companyId)));
    if (!run) throw new HttpError(404, "Depreciation run not found.");
    if (run.reversalVoucherId) throw new HttpError(409, "This run is already reversed.");
    const [voucher] = await tx.select().from(S.journalVoucher).where(eq(S.journalVoucher.id, run.voucherId));
    const done = await reverseJournalVoucher(run.voucherId, companyId, actor, { tx, internalSource: true, date: voucher.voucherDate, reason: "Depreciation run reversed" });
    await tx.update(S.depreciationRun).set({ reversalVoucherId: done.reversalVoucherId }).where(eq(S.depreciationRun.id, id));
    return { id, voucherNumber: done.voucherNumber };
  });
}

// ---------------------------------------------------------------------------------------------------------------------------
// INCOME TAX POOLS (the whole company, not one branch)
// ---------------------------------------------------------------------------------------------------------------------------
export async function taxRegister(companyId: number, fy: number) {
  const [assets, inputs] = await Promise.all([
    db.select().from(S.fixedAsset).where(eq(S.fixedAsset.companyId, companyId)).orderBy(asc(S.fixedAsset.code)),
    db.select().from(S.taxPoolYear).where(eq(S.taxPoolYear.companyId, companyId)),
  ]);
  const tax = assets.map(taxOf);
  const stated: PoolYearInput[] = inputs.map((i) => ({
    fy: i.fy, pool: i.pool as PoolYearInput["pool"], openingBase: i.openingBase === null ? null : paise(i.openingBase),
    repair: paise(i.repair), emptied: i.emptied, extraRate: i.extraRate,
  }));
  const pools = POOLS.filter((p) => p !== "E").map((pool) => {
    const year = poolYears(pool as PoolYearInput["pool"], tax, stated, fy).find((y) => y.fy === fy);
    const input = inputs.find((i) => i.fy === fy && i.pool === pool);
    const money = (k: "opening" | "broughtForward" | "repairAdded" | "cost3" | "cost2" | "cost1" | "absorbed" | "disposals" | "base" | "depreciation" | "closing" | "repair" | "repairAllowed" | "repairExcess" | "carryForward" | "gain" | "loss") => rs(year?.[k] ?? 0n);
    return {
      pool, ratePercent: year?.ratePercent ?? null,
      opening: money("opening"), broughtForward: money("broughtForward"), repairAdded: money("repairAdded"), cost3: money("cost3"), cost2: money("cost2"),
      cost1: money("cost1"), absorbed: money("absorbed"), disposals: money("disposals"), base: money("base"), depreciation: money("depreciation"),
      closing: money("closing"), repair: money("repair"), repairAllowed: money("repairAllowed"), repairExcess: money("repairExcess"),
      carryForward: money("carryForward"), gain: money("gain"), loss: money("loss"),
      input: { openingBase: input?.openingBase == null ? "" : rs(paise(input.openingBase)), repair: rs(paise(input?.repair)), emptied: !!input?.emptied, extraRate: !!input?.extraRate },
    };
  });
  const intangibles = assets.filter((a) => a.pool === "E").map((a) => {
    const y = intangibleYear(taxOf(a), fy);
    return { id: a.id, code: a.code, name: a.name, lifeYears: Math.max(1, Math.round((a.lifeMonths ?? 12) / 6)) / 2, cost: rs(paise(a.cost)),
      opening: rs(y.opening), addition: rs(y.addition), depreciation: rs(y.depreciation), closing: rs(y.closing), gain: rs(y.gain), loss: rs(y.loss) };
  }).filter((r) => [r.opening, r.addition, r.gain, r.loss].some((v) => paise(v) > 0n));
  return { pools, intangibles };
}

export function savePoolYear(o: { companyId: number; fy: number; pool: string; openingBase: string; repair: string; emptied: boolean; extraRate: boolean }, actor: Actor) {
  return inActorTx(actor, undefined, async (tx) => {
    await lockRegister(tx, o.companyId);
    const values = { openingBase: o.openingBase === "" ? null : rs(paise(o.openingBase)), repair: rs(paise(o.repair)), emptied: o.emptied, extraRate: o.extraRate };
    await tx.insert(S.taxPoolYear).values({ companyId: o.companyId, fy: o.fy, pool: o.pool, ...values })
      .onConflictDoUpdate({ target: [S.taxPoolYear.companyId, S.taxPoolYear.fy, S.taxPoolYear.pool], set: { ...values, updatedAt: new Date() } });
    return { ok: true };
  });
}
