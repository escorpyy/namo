import { and, eq } from "drizzle-orm";
import * as S from "../../db/schema";
import { HttpError } from "../../routes/_util";
import { assertDecimalPlaces, type Tx } from "./common";
import { type Micro, ZERO, fmt, mul, roundTo, toMicro } from "./money";
import { ruleOutcome } from "../entryControl";
import { basicAmountVarianceExceeds } from "../../../shared/purchase-calculation";

// What a user types on one grid row of an order, challan or bill. Everything else is worked out here.
export type LineInput = {
  productId: number;
  altQty?: string | number | null; // quantity in the alternate unit (the first Uom column)
  altUnitId?: number | null;
  qty?: string | number | null; // quantity in the stock unit (the second Uom column); derived when altQty is given
  unitId?: number | null;
  rate?: string | number | null;
  basicAmount?: string | number | null;
};

export type ResolvedLine = {
  lineNumber: number;
  productId: number;
  productType: "STOCK" | "NON_STOCK" | "SERVICE" | "FIXED_ASSET" | "BUNDLE";
  altQty: Micro | null;
  altUnitId: number | null;
  qty: Micro;
  unitId: number;
  rate: Micro;
  basicAmount: Micro; // qty * rate, whole paisa
  manualBasicAmount: boolean;
  tracksBatch: boolean;
  tracksExpiry: boolean;
};

export function assertBasicAmountVariance(
  lines: ResolvedLine[],
  control: { rule: "IGNORE" | "WARN" | "BLOCK"; thresholdPercent: string; thresholdAmount: string },
  acknowledge?: boolean,
) {
  if (control.rule === "IGNORE") return;
  const pct = toMicro(control.thresholdPercent), floor = toMicro(control.thresholdAmount);
  for (const line of lines) {
    if (!line.manualBasicAmount) continue;
    const calculated = roundTo(mul(line.qty, line.rate), 2);
    const difference = line.basicAmount >= calculated ? line.basicAmount - calculated : calculated - line.basicAmount;
    if (basicAmountVarianceExceeds(calculated, line.basicAmount, pct, floor)) {
      ruleOutcome(control.rule, acknowledge, `Line ${line.lineNumber}: entered basic amount ${fmt(line.basicAmount, 2)} differs from quantity × rate (${fmt(calculated, 2)}) by ${fmt(difference, 2)}, above the ${control.thresholdPercent}% and NPR ${control.thresholdAmount} tolerance.`, "lines");
    }
  }
}

// Turns typed rows into complete rows:
//  - the product must belong to the company, be active, and be something you can buy (not a bundle)
//  - STOCK products are kept in their base unit; a quantity typed in an alternate unit becomes
//    qty = altQty * AlternateUnit.conversionFactor (the typed qty is ignored in that case)
//  - basicAmount = qty * rate rounded to paisa
export async function resolveLines(tx: Tx, companyId: number, rows: LineInput[], opts: { allowZeroQty?: boolean; allowManualBasicAmount?: boolean } = {}): Promise<ResolvedLine[]> {
  const out: ResolvedLine[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const n = i + 1;
    const where = (m: string) => `Line ${n}: ${m}`;
    const [p] = await tx.select().from(S.product).where(and(eq(S.product.id, r.productId), eq(S.product.companyId, companyId)));
    if (!p) throw new HttpError(400, where("product not found in this company."), "lines");
    if (!p.isActive) throw new HttpError(409, where(`product ${p.code} is not active.`), "lines");
    if (p.type === "BUNDLE") throw new HttpError(400, where(`${p.code} is a bundle; buy its components instead.`), "lines");

    let unitId = r.unitId ?? null;
    let qty = r.qty === null || r.qty === undefined || r.qty === "" ? null : toMicro(r.qty);
    let altQty: Micro | null = null;
    let altUnitId: number | null = null;
    let tracksBatch = false;
    let tracksExpiry = false;

    if (p.type === "STOCK") {
      const [sd] = await tx.select().from(S.stockDetail).where(eq(S.stockDetail.productId, p.id));
      if (!sd) throw new HttpError(409, where(`stock product ${p.code} has no stock details.`), "lines");
      tracksBatch = sd.tracksBatch;
      tracksExpiry = sd.tracksExpiry;
      if (r.altQty !== null && r.altQty !== undefined && r.altQty !== "") {
        if (!r.altUnitId) throw new HttpError(400, where("an alternate quantity needs an alternate unit."), "lines");
        altQty = toMicro(r.altQty);
        altUnitId = r.altUnitId;
        let factor: Micro;
        if (altUnitId === sd.baseUnitId) factor = toMicro("1");
        else {
          const [au] = await tx.select().from(S.alternateUnit).where(and(eq(S.alternateUnit.stockDetailId, sd.id), eq(S.alternateUnit.unitId, altUnitId)));
          if (!au) throw new HttpError(400, where(`that unit is not an alternate unit of ${p.code}.`), "lines");
          factor = toMicro(au.conversionFactor);
        }
        qty = roundTo(mul(altQty, factor), 6);
        unitId = sd.baseUnitId;
      } else {
        if (r.altUnitId) throw new HttpError(400, where("an alternate unit needs an alternate quantity."), "lines");
        unitId = unitId ?? sd.baseUnitId;
        if (unitId !== sd.baseUnitId) throw new HttpError(400, where(`quantity of ${p.code} is kept in its base unit; use the alternate unit column for other units.`), "lines");
      }
    } else {
      if (r.altQty !== null && r.altQty !== undefined && r.altQty !== "") throw new HttpError(400, where("alternate units exist only for stock products."), "lines");
      // Non-stock goods and services carry their own unit; use it when none is typed.
      if (!unitId && p.type === "NON_STOCK") unitId = (await tx.select({ u: S.nonStockDetail.unitId }).from(S.nonStockDetail).where(eq(S.nonStockDetail.productId, p.id)))[0]?.u ?? null;
      if (!unitId && p.type === "SERVICE") unitId = (await tx.select({ u: S.serviceDetail.unitId }).from(S.serviceDetail).where(eq(S.serviceDetail.productId, p.id)))[0]?.u ?? null;
    }

    if (qty === null) throw new HttpError(400, where("quantity is required."), "lines");
    if (qty < ZERO || (!opts.allowZeroQty && qty === ZERO)) throw new HttpError(400, where("quantity must be greater than zero."), "lines");
    if (!unitId) throw new HttpError(400, where("unit is required."), "lines");
    const typedQty = altQty === null ? r.qty : r.altQty;
    const typedUnitId = altQty === null ? unitId : altUnitId;
    const [unit] = typedUnitId ? await tx.select({ code: S.productUnit.code, decimalPlaces: S.productUnit.decimalPlaces }).from(S.productUnit).where(and(eq(S.productUnit.id, typedUnitId), eq(S.productUnit.companyId, companyId))) : [];
    if (!unit) throw new HttpError(400, where("unit not found in this company."), "lines");
    assertDecimalPlaces(typedQty, unit.decimalPlaces, where(`quantity can have at most ${unit.decimalPlaces} decimal place${unit.decimalPlaces === 1 ? "" : "s"} for ${unit.code}.`), "lines");
    assertDecimalPlaces(r.rate ?? 0, 6, where("rate can have at most 6 decimal places."), "lines");
    const rate = toMicro(r.rate ?? 0);
    if (rate < ZERO) throw new HttpError(400, where("rate cannot be negative."), "lines");
    const hasManualAmount = r.basicAmount !== null && r.basicAmount !== undefined && String(r.basicAmount).trim() !== "";
    if (hasManualAmount && !opts.allowManualBasicAmount) throw new HttpError(400, where("manual basic amount is not allowed for this document."), "lines");
    if (hasManualAmount) assertDecimalPlaces(r.basicAmount, 2, where("basic amount can have at most 2 decimal places."), "lines");
    const enteredAmount = hasManualAmount ? toMicro(r.basicAmount) : null;
    if (enteredAmount !== null && enteredAmount < ZERO) throw new HttpError(400, where("basic amount cannot be negative."), "lines");

    out.push({
      lineNumber: n, productId: p.id, productType: p.type as ResolvedLine["productType"],
      altQty, altUnitId, qty, unitId, rate,
      basicAmount: enteredAmount === null ? roundTo(mul(qty, rate), 2) : roundTo(enteredAmount, 2), manualBasicAmount: enteredAmount !== null,
      tracksBatch, tracksExpiry,
    });
  }
  return out;
}
