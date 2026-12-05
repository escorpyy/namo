export type YearDates = { code: string; startDate: string; endDate: string };
export type Period = { fiscalYear: string; from: string; to: string };

const DAY = 86_400_000;
const time = (date: string) => Date.parse(`${date.slice(0, 10)}T00:00:00Z`);
const iso = (value: number) => new Date(value).toISOString().slice(0, 10);

/**
 * The same period of the fiscal year before `fyStart`, or null when the company has no such year.
 * Dates are matched by position in the year, not by calendar date: a Nepali fiscal year does not start on the same AD day every year.
 */
export function previousYearPeriod(years: YearDates[], fyStart: string, fyEnd: string, from: string, to: string): Period | null {
  const start = time(fyStart);
  // The year must end just before this one starts; an older year after a gap is not "last year".
  const prior = years.find((y) => time(y.endDate) < start && start - time(y.endDate) <= 7 * DAY);
  if (!prior) return null;
  const priorStart = time(prior.startDate), priorEnd = time(prior.endDate);
  const map = (date: string) => time(date) >= time(fyEnd) ? priorEnd : Math.min(priorStart + (time(date) - start), priorEnd);
  return { fiscalYear: prior.code, from: iso(map(from)), to: iso(map(to)) };
}

type Row<T> = { code: string; visible: boolean; children: T[] };

/** Keep a line on screen when only last year has an amount on it. */
export function showComparativeRows<T extends Row<T>>(current: T[], previous: T[]): T[] {
  const shown = new Set<string>();
  const collect = (rows: T[]) => rows.forEach((row) => { if (row.visible) shown.add(row.code); collect(row.children); });
  collect(previous);
  const apply = (rows: T[]): T[] => rows.map((row) => ({ ...row, visible: row.visible || shown.has(row.code), children: apply(row.children) }));
  return apply(current);
}
