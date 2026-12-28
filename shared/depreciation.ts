// DEPRECIATION AND AMORTISATION, pure arithmetic. Money is whole paisa (bigint). Dates are given in BS: the Nepali fiscal year starts on
// 1 Shrawan (month 4) and is named here by the BS year it starts in (2083 = FY 2083/84).
//
// TAX (Income Tax Act 2058, section 19 and schedule 2): pools A-D are declining balance; a purchase counts 3/3 (Shrawan-Poush),
// 2/3 (Magh-Chaitra) or 1/3 (Baisakh-Ashadh) and the rest the next year; a remainder under Rs 2,000 is claimed in full; repairs are
// deductible up to 7% of the pool's base and the excess joins the pool next year. Class E (intangibles) is straight line, asset by asset.
// BOOKS: each asset by straight line or written down value, month by month.

export const POOLS = ["A", "B", "C", "D", "E"] as const;
export type Pool = (typeof POOLS)[number];
export const POOL_LABEL: Record<Pool, string> = {
  A: "A: Buildings and structures (5%)",
  B: "B: Computers, furniture, office equipment (25%)",
  C: "C: Automobiles, buses, minibuses (20%)",
  D: "D: Machinery and other assets (15%)",
  E: "E: Intangibles (cost over life)",
};
export const POOL_RATE: Record<Exclude<Pool, "E">, number> = { A: 5, B: 25, C: 20, D: 15 };
export const SMALL_BALANCE = 200_000n; // Rs 2,000 in paisa
export const REPAIR_LIMIT_PERCENT = 7n;

export type BsDate = { y: number; m: number; d: number };
export const parseBs = (s: string): BsDate => { const [y, m, d] = s.split(/\D+/).map(Number); return { y, m, d }; };
/** The BS year a date's fiscal year starts in. */
export const fyOf = (b: BsDate) => (b.m >= 4 ? b.y : b.y - 1);
export const fyLabel = (fy: number) => `${fy}/${String((fy + 1) % 100).padStart(2, "0")}`;
/** Month of the fiscal year: Shrawan = 1 ... Ashadh = 12. */
export const fyMonth = (b: BsDate) => ((b.m + 8) % 12) + 1;
export const FY_MONTHS = ["Shrawan", "Bhadra", "Ashwin", "Kartik", "Mangsir", "Poush", "Magh", "Falgun", "Chaitra", "Baisakh", "Jestha", "Ashadh"];
/** Thirds of the cost that count in the year of purchase. */
export const absorbedThirds = (b: BsDate): 1 | 2 | 3 => (fyMonth(b) <= 6 ? 3 : fyMonth(b) <= 9 ? 2 : 1);

/** a / b rounded half up, for non-negative a. */
const div = (a: bigint, b: bigint) => (a * 2n + b) / (b * 2n);
const min = (a: bigint, b: bigint) => (a < b ? a : b);
const max = (a: bigint, b: bigint) => (a > b ? a : b);

export type TaxAsset = { id: number; pool: Pool; cost: bigint; acquired: BsDate; disposed: BsDate | null; proceeds: bigint; lifeMonths: number | null; priorAccumulated: bigint; fromOpening: boolean };
/** What the user states about one pool in one fiscal year. */
export type PoolYearInput = { fy: number; pool: Exclude<Pool, "E">; openingBase: bigint | null; repair: bigint; emptied: boolean; extraRate: boolean };

export type PoolYear = {
  fy: number; pool: Exclude<Pool, "E">;
  opening: bigint; broughtForward: bigint; repairAdded: bigint;
  cost3: bigint; cost2: bigint; cost1: bigint; absorbed: bigint; disposals: bigint;
  base: bigint; ratePercent: number; depreciation: bigint; closing: bigint;
  repair: bigint; repairAllowed: bigint; repairExcess: bigint; carryForward: bigint;
  gain: bigint; loss: bigint; emptied: boolean;
};

/**
 * One pool rolled from its first year to `toFy`. An asset marked `fromOpening` is already inside the stated opening base, so it is not
 * added again (selling it later still takes its proceeds out of the pool).
 */
export function poolYears(pool: Exclude<Pool, "E">, assets: TaxAsset[], inputs: PoolYearInput[], toFy: number): PoolYear[] {
  const mine = assets.filter((a) => a.pool === pool);
  const stated = inputs.filter((i) => i.pool === pool);
  const starts = [...mine.filter((a) => !a.fromOpening).map((a) => fyOf(a.acquired)), ...stated.map((i) => i.fy),
    ...mine.filter((a) => a.disposed).map((a) => fyOf(a.disposed!))];
  if (!starts.length) return [];
  const out: PoolYear[] = [];
  let closing = 0n, unabsorbed = 0n, excess = 0n, extra = false;
  for (let fy = Math.min(...starts); fy <= toFy; fy++) {
    const input = stated.find((i) => i.fy === fy);
    extra = input ? input.extraRate : extra;
    const opening = input?.openingBase ?? closing;
    const broughtForward = input?.openingBase != null ? 0n : unabsorbed;
    const repairAdded = input?.openingBase != null ? 0n : excess;
    let cost3 = 0n, cost2 = 0n, cost1 = 0n, absorbed = 0n, disposals = 0n;
    for (const a of mine) {
      if (!a.fromOpening && fyOf(a.acquired) === fy) {
        const thirds = absorbedThirds(a.acquired);
        if (thirds === 3) cost3 += a.cost; else if (thirds === 2) cost2 += a.cost; else cost1 += a.cost;
        absorbed += div(a.cost * BigInt(thirds), 3n);
      }
      if (a.disposed && fyOf(a.disposed) === fy) disposals += a.proceeds;
    }
    const emptied = !!input?.emptied;
    const rate = (POOL_RATE[pool] * (extra ? 4 : 3)) / 3;
    const net = opening + broughtForward + repairAdded + absorbed - disposals;
    let gain = 0n, loss = 0n, base = max(net, 0n), depreciation = 0n, later = cost3 + cost2 + cost1 - absorbed;
    if (emptied) {
      // every asset of the pool has gone: the whole remaining value, including what would have been added next year, is a gain or a loss
      const value = net + later;
      if (value >= 0n) loss = value; else gain = -value;
      base = 0n; later = 0n;
    } else {
      if (net < 0n) gain = -net;
      depreciation = div(base * BigInt(POOL_RATE[pool]) * (extra ? 4n : 3n), 300n);
      if (base - depreciation < SMALL_BALANCE) depreciation = base;
    }
    const repair = input?.repair ?? 0n;
    const repairAllowed = min(repair, div(base * REPAIR_LIMIT_PERCENT, 100n));
    closing = base - depreciation;
    unabsorbed = later;
    excess = repair - repairAllowed;
    out.push({ fy, pool, opening, broughtForward, repairAdded, cost3, cost2, cost1, absorbed, disposals, base, ratePercent: Math.round(rate * 100) / 100,
      depreciation, closing, repair, repairAllowed, repairExcess: excess, carryForward: later + excess, gain, loss, emptied });
  }
  return out;
}

/** Class E: an intangible's tax charge for one fiscal year. Life is rounded to the nearest half year. */
export function intangibleYear(a: TaxAsset, fy: number) {
  const halfYears = BigInt(Math.max(1, Math.round((a.lifeMonths ?? 12) / 6)));
  const yearly = div(a.cost * 2n, halfYears);
  const first = fyOf(a.acquired), end = a.disposed ? fyOf(a.disposed) : null;
  let written = 0n, charge = 0n; // tax written off follows from cost and life, whatever the books say
  const opening = () => a.cost - written;
  for (let y = first; y <= fy; y++) {
    if (end !== null && y >= end) break;
    charge = min(yearly, max(a.cost - written, 0n));
    if (y < fy) written += charge;
    if (a.cost - written < SMALL_BALANCE && y === fy) charge = max(a.cost - written, 0n);
  }
  if (fy < first || (end !== null && fy > end)) return { opening: 0n, addition: 0n, depreciation: 0n, closing: 0n, gain: 0n, loss: 0n };
  const addition = fy === first ? a.cost : 0n;
  if (end === fy) {
    const left = max(opening(), 0n);
    return { opening: left - addition, addition, depreciation: 0n, closing: 0n, gain: max(a.proceeds - left, 0n), loss: max(left - a.proceeds, 0n) };
  }
  return { opening: opening() - addition, addition, depreciation: charge, closing: max(opening() - charge, 0n), gain: 0n, loss: 0n };
}

export type BookAsset = {
  cost: bigint; salvage: bigint; method: "STRAIGHT_LINE" | "WRITTEN_DOWN_VALUE"; lifeMonths: number | null; ratePercent: number | null;
  /** depreciation starts in this month (the month counts in full) */ start: BsDate; priorAccumulated: bigint; disposed: BsDate | null;
};
const monthIndex = (fy: number, month: number) => fy * 12 + month - 1;

/**
 * Accumulated book depreciation at the end of month `month` (1 = Shrawan) of fiscal year `fy`, including what was charged before the
 * register. Nothing is charged for the month of disposal or after it. Cumulative rounding, so the months always add up exactly.
 */
export function accumulatedAt(a: BookAsset, fy: number, month: number): bigint {
  const first = monthIndex(fyOf(a.start), fyMonth(a.start));
  let last = monthIndex(fy, month);
  if (a.disposed) last = Math.min(last, monthIndex(fyOf(a.disposed), fyMonth(a.disposed)) - 1);
  const depreciable = max(a.cost - a.salvage, 0n);
  if (last < first) return a.priorAccumulated;
  const room = max(depreciable - a.priorAccumulated, 0n);
  if (a.method === "STRAIGHT_LINE") {
    const life = a.lifeMonths ?? 0;
    if (life <= 0) return a.priorAccumulated;
    return a.priorAccumulated + min(room, div(depreciable * BigInt(last - first + 1), BigInt(life)));
  }
  const rate = BigInt(Math.round((a.ratePercent ?? 0) * 100)); // hundredths of a percent
  let value = a.cost - a.priorAccumulated, charged = 0n;
  for (let from = first; from <= last; ) {
    const yearEnd = from - (from % 12) + 11;
    const to = Math.min(last, yearEnd);
    const part = div(value * rate * BigInt(to - from + 1), 120_000n);
    charged += part; value -= part; from = to + 1;
  }
  return a.priorAccumulated + min(room, charged);
}
