import { createContext, useContext } from "react";
import type { StatusInfo } from "../types";

/**
 * Browsing saved records with the arrows: the workspace fetches the next record first, while the current one stays on
 * screen, and parks it here. The entry that mounts for it picks it up at once, so no "Loading…" screen shows in between.
 */
const parked = new Map<string, unknown>();
export function parkRecord(id: number, record: unknown) { parked.clear(); parked.set(String(id), record); }
/** The parked record, if it is the one asked for. It is dropped right after (not at once: React may read it twice while mounting). */
export function takeRecord<T>(id: number | null | undefined): T | undefined {
  if (!id) return undefined;
  const record = parked.get(String(id)) as T | undefined;
  if (record !== undefined) window.setTimeout(() => { if (parked.get(String(id)) === record) parked.delete(String(id)); }, 0);
  return record;
}

/** How many records the workspace lists, for the status bar of the entry open in one of its tabs. */
export const RecordCount = createContext<number | null>(null);
export function useStatusCount(status: StatusInfo): StatusInfo {
  const count = useContext(RecordCount);
  return count === null ? status : { ...status, count, shown: count };
}
