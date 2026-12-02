import { adToBs, bsToAd } from "./nepaliDate";

export const BS_MONTHS = ["Baisakh", "Jestha", "Ashadh", "Shrawan", "Bhadra", "Ashwin", "Kartik", "Mangsir", "Poush", "Magh", "Falgun", "Chaitra"];
export type VatPeriod = { key: string; label: string; year: string; month: string; from: string; to: string };

const dayBefore = (ad: string) => new Date(Date.parse(`${ad}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);

/** The fiscal year's tax periods: each BS month in it, then the whole year. Dates are AD. */
export function vatPeriods(fyStart: string, fyEnd: string): VatPeriod[] {
  const start = fyStart.slice(0, 10), end = fyEnd.slice(0, 10);
  const first = adToBs(start), last = adToBs(end);
  if (!first || !last) return [];
  let [y, m] = first.split("-").map(Number);
  const out: VatPeriod[] = [];
  for (let i = 0; i < 24; i++) {
    const ym = `${y}-${String(m).padStart(2, "0")}`;
    if (ym > last.slice(0, 7)) break;
    const next = m === 12 ? [y + 1, 1] : [y, m + 1];
    const a = bsToAd(`${ym}-01`), b = bsToAd(`${next[0]}-${String(next[1]).padStart(2, "0")}-01`);
    if (!a || !b) break;
    const to = dayBefore(b);
    out.push({ key: ym, label: `${BS_MONTHS[m - 1]} ${y}`, year: String(y), month: BS_MONTHS[m - 1], from: a < start ? start : a, to: to > end ? end : to });
    [y, m] = next;
  }
  const whole = `${first.slice(0, 4)}/${last.slice(0, 4).slice(2)}`;
  out.push({ key: "year", label: "Whole fiscal year", year: whole, month: "Whole year", from: start, to: end });
  return out;
}

/** A date as the registers print it: BS with dots, 2083.08.16. */
export const bsDot = (ad: string) => (ad ? (adToBs(ad) ?? ad).replace(/-/g, ".") : "");
