// The column order and the saved setups of the Purchase Register. Both are kept in this browser only.
import type { Filters, Sort } from "./purchaseRegister";

export type Setup = {
  name: string;
  period: { from: string; to: string } | null; // null = the whole fiscal year, whichever year is open
  filters: Filters; levels: string[]; totalsOnly: boolean; sort: Sort; search: string;
  shown: Record<string, boolean>; columnOrder: string[];
};

/** Columns in the user's order. One the order does not know (a new term) stays right after its usual left neighbour. */
export function orderColumns<T extends { id: string }>(columns: T[], order: string[]): T[] {
  const byId = new Map(columns.map((c) => [c.id, c]));
  const out = order.flatMap((id) => byId.get(id) ?? []);
  columns.forEach((c, i) => {
    if (order.includes(c.id)) return;
    out.splice(i === 0 ? 0 : out.indexOf(columns[i - 1]) + 1, 0, c);
  });
  return out;
}

/** The ids with `id` moved to where `target` is now. */
export function moveColumn(ids: string[], id: string, target: string): string[] {
  const from = ids.indexOf(id), to = ids.indexOf(target);
  if (from < 0 || to < 0 || from === to) return ids;
  const next = ids.slice();
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** Saving under a name that exists replaces that setup. */
export function withSetup<T extends { name: string } = Setup>(list: T[], setup: T): T[] {
  const same = (s: T) => s.name.toLowerCase() === setup.name.toLowerCase();
  return [...list.filter((s) => !same(s)), setup].sort((a, b) => a.name.localeCompare(b.name));
}

export function readStored<T>(key: string, fallback: T): T {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    return value && Array.isArray(value) === Array.isArray(fallback) ? value as T : fallback;
  } catch { return fallback; }
}
export function store(key: string, value: unknown): boolean {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}
