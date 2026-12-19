// The Stock Ledger Report's rows: one per movement (and one per opening balance), then filtered, searched, grouped, totalled and sorted in the browser.
// Same way of working as the Purchase Register (purchaseRegister.ts), on stock lines.
import type { StockLedgerResult } from "../api";
import { monthOf, type Filters, type Sort } from "./purchaseRegister";

export const NOT_SET = "Not set";
/** Everything the ledger can be grouped or filtered by. */
export const DIMENSIONS: { id: string; label: string; more?: boolean }[] = [
  { id: "product", label: "Product" }, { id: "productGroup", label: "Product group" }, { id: "productSubGroup", label: "Product sub group" }, { id: "stockCategory", label: "Stock category" },
  { id: "location", label: "Location" }, { id: "batch", label: "Batch" }, { id: "docType", label: "Document type" }, { id: "party", label: "Party" },
  { id: "month", label: "Month" }, { id: "direction", label: "In / Out" }, { id: "unit", label: "Unit", more: true },
];
export const dimensionLabel = (id: string) => DIMENSIONS.find((d) => d.id === id)?.label ?? id;
// ticks inside one family add together (a whole group plus two other products); different families narrow each other
const FAMILIES = [["productGroup", "productSubGroup", "product"]];

export const addUp = (values: number[]) => values.reduce((a, v) => a + Math.round(v * 100), 0) / 100;
const addQty = (values: number[]) => values.reduce((a, v) => a + Math.round(v * 1e6), 0) / 1e6;

export type LedgerRow = {
  key: string; kind: "OPENING" | "MOVEMENT" | "GROUP"; date: string | null; code: string; product: string; unit: string;
  docLabel: string; docNo: string; docId: number | null; screen: string | null; party: string; location: string; batch: string;
  openQty: number; inQty: number; outQty: number;
  /** the stock after this line (a group: after its last line, worked out as opening + in - out); null on an opening balance line */ closeQty: number | null;
  /** this location + batch's own balance after the line */ bucketQty: number | null;
  // value mode (zero / null when the report was loaded without values)
  openValue: number; inValue: number; outValue: number; closeValue: number | null; rate: number | null; balanceRate: number | null; receiptCost: number | null; missingCost: boolean;
  lines: number;
  dims: Record<string, string>;
};
export type LedgerColumn = { id: string; label: string; kind: "date" | "text" | "qty" | "money" | "rate"; off?: boolean; value: (r: LedgerRow) => string | number | null };

const num = (v: string | null | undefined) => (v === null || v === undefined || v === "" ? null : Number(v));

export function ledgerRows(data: StockLedgerResult, calendar: "BS" | "AD"): LedgerRow[] {
  return data.rows.map((r): LedgerRow => {
    const qty = Number(r.qty), opening = r.kind === "OPENING", value = Number(r.value ?? 0);
    const location = r.location ?? (r.locationId === null ? "No location" : "Location " + r.locationId);
    return {
      key: r.key, kind: r.kind, date: r.date, code: r.code, product: r.product, unit: r.unit,
      docLabel: r.docLabel, docNo: r.docNo, docId: r.docId, screen: r.screen, party: r.party, location, batch: r.batchNo ?? "",
      openQty: Number(r.openQty), inQty: qty > 0 ? qty : 0, outQty: qty < 0 ? -qty : 0, closeQty: num(r.balanceQty), bucketQty: num(r.bucketQty),
      openValue: Number(r.openValue ?? 0), inValue: qty > 0 ? value : 0, outValue: qty < 0 ? -value : 0, closeValue: num(r.balanceValue),
      rate: num(r.rate), balanceRate: num(r.balanceRate), receiptCost: num(r.receiptCost), missingCost: !!r.missingCost, lines: 1,
      dims: {
        product: `${r.product} (${r.code})`, productGroup: r.group, productSubGroup: `${r.group} › ${r.subGroup}`, stockCategory: r.category ?? NOT_SET,
        location, batch: r.batchNo ?? NOT_SET, docType: r.docLabel, party: r.party || NOT_SET, month: monthOf(r.date, calendar), unit: r.unit,
        direction: opening ? "Opening balance" : qty > 0 ? "In" : "Out",
      },
    };
  });
}

export function filterRows(rows: LedgerRow[], filters: Filters, search: string): LedgerRow[] {
  const active = Object.keys(filters).filter((id) => filters[id].length);
  const groups = [...FAMILIES.map((f) => f.filter((id) => active.includes(id))).filter((f) => f.length), ...active.filter((id) => !FAMILIES.some((f) => f.includes(id))).map((id) => [id])];
  const needle = search.trim().toLowerCase();
  return rows.filter((r) => groups.every((g) => g.some((id) => filters[id].includes(r.dims[id])))
    && (!needle || [r.docNo, r.party, r.product, r.code, r.batch, r.location, r.docLabel].some((v) => v.toLowerCase().includes(needle))));
}

const SAME = ["date", "code", "product", "unit", "docLabel", "docNo", "party", "location", "batch"] as const;
/** One row standing for many: what they share is kept, quantities and values are added, and the closing is opening + in - out. */
export function collapse(rows: LedgerRow[], key: string): LedgerRow {
  const first = rows[0];
  const shared = Object.fromEntries(SAME.map((k) => [k, rows.every((r) => r[k] === first[k]) ? first[k] : k === "date" ? null : ""])) as Pick<LedgerRow, (typeof SAME)[number]>;
  const openQty = addQty(rows.map((r) => r.openQty)), inQty = addQty(rows.map((r) => r.inQty)), outQty = addQty(rows.map((r) => r.outQty));
  const openValue = addUp(rows.map((r) => r.openValue)), inValue = addUp(rows.map((r) => r.inValue)), outValue = addUp(rows.map((r) => r.outValue));
  const products = new Set(rows.map((r) => r.dims.product));
  const valued = rows.some((r) => r.closeValue !== null || r.openValue !== 0 || r.inValue !== 0 || r.outValue !== 0);
  const closeQty = addQty([openQty, inQty, -outQty]), closeValue = valued ? addUp([openValue, inValue, -outValue]) : null;
  return {
    ...shared, key, kind: "GROUP", docId: rows.length === 1 ? first.docId : null, screen: rows.length === 1 ? first.screen : null,
    product: shared.product || `${products.size} products`, unit: rows.every((r) => r.unit === first.unit) ? first.unit : "Mixed",
    openQty, inQty, outQty, closeQty, bucketQty: null, openValue, inValue, outValue, closeValue,
    rate: null, balanceRate: closeValue !== null && closeQty > 0 && closeValue > 0 ? closeValue / closeQty : null, receiptCost: null, missingCost: rows.some((r) => r.missingCost),
    lines: rows.length, dims: first.dims,
  };
}

function compare(a: string | number | null, b: string | number | null) {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a ?? "").localeCompare(String(b ?? ""), undefined, { numeric: true });
}
function sortBy<T>(items: T[], row: (item: T) => LedgerRow, sort: Sort, columns: LedgerColumn[]): T[] {
  const column = sort && columns.find((c) => c.id === sort.id);
  return column ? items.slice().sort((a, b) => sort!.dir * compare(column.value(row(a)), column.value(row(b)))) : items;
}

export type Entry = { kind: "group"; level: number; label: string; key: string; row: LedgerRow } | { kind: "row"; row: LedgerRow };
type Options = { levels: string[]; totalsOnly: boolean; sort: Sort; columns: LedgerColumn[] };

/** What the table shows, top to bottom. With totals only, each innermost group is one row. Opening balances stay first inside their group. */
export function layout(rows: LedgerRow[], o: Options): Entry[] {
  const walk = (list: LedgerRow[], level: number, path: string): Entry[] => {
    if (level >= o.levels.length) return sortBy(list, (r) => r, o.sort, o.columns).map((row) => ({ kind: "row", row }));
    const by = new Map<string, LedgerRow[]>();
    for (const r of list) { const v = r.dims[o.levels[level]]; const g = by.get(v); if (g) g.push(r); else by.set(v, [r]); }
    let groups = [...by].sort((a, b) => compare(a[0], b[0])).map(([label, members]) => ({ label, members, key: `${path}/${label}`, row: collapse(members, `${path}/${label}`) }));
    groups = sortBy(groups, (g) => g.row, o.sort, o.columns);
    if (o.totalsOnly && level === o.levels.length - 1) return groups.map((g) => ({ kind: "row", row: g.row }));
    return groups.flatMap((g): Entry[] => [{ kind: "group", level, label: g.label, key: g.key, row: g.row }, ...walk(g.members, level + 1, g.key)]);
  };
  return walk(rows, 0, "");
}

export function ledgerColumns(valued: boolean): LedgerColumn[] {
  const qty: LedgerColumn[] = [
    { id: "date", label: "Date", kind: "date", value: (r) => r.date },
    { id: "docLabel", label: "Document", kind: "text", value: (r) => r.docLabel },
    { id: "docNo", label: "Doc no", kind: "text", value: (r) => r.docNo },
    { id: "party", label: "Party", kind: "text", value: (r) => r.party },
    { id: "product", label: "Product", kind: "text", value: (r) => r.product },
    { id: "code", label: "Code", kind: "text", off: true, value: (r) => r.code },
    { id: "unit", label: "Unit", kind: "text", value: (r) => r.unit },
    { id: "location", label: "Location", kind: "text", value: (r) => r.location },
    { id: "batch", label: "Batch", kind: "text", value: (r) => r.batch },
    { id: "openQty", label: "Opening qty", kind: "qty", value: (r) => (r.openQty === 0 && r.kind === "MOVEMENT" ? null : r.openQty) },
    { id: "inQty", label: "In qty", kind: "qty", value: (r) => (r.inQty === 0 && r.kind !== "GROUP" ? null : r.inQty) },
    { id: "outQty", label: "Out qty", kind: "qty", value: (r) => (r.outQty === 0 && r.kind !== "GROUP" ? null : r.outQty) },
    { id: "closeQty", label: "Balance qty", kind: "qty", value: (r) => r.closeQty },
    { id: "bucketQty", label: "Balance (location / batch)", kind: "qty", off: true, value: (r) => r.bucketQty },
  ];
  if (!valued) return qty;
  const at = qty.findIndex((c) => c.id === "closeQty");
  const money: LedgerColumn[] = [
    { id: "openValue", label: "Opening value", kind: "money", value: (r) => (r.openValue === 0 && r.kind === "MOVEMENT" ? null : r.openValue) },
    { id: "inValue", label: "In value", kind: "money", value: (r) => (r.inValue === 0 && r.kind !== "GROUP" ? null : r.inValue) },
    { id: "outValue", label: "Out value", kind: "money", value: (r) => (r.outValue === 0 && r.kind !== "GROUP" ? null : r.outValue) },
    { id: "closeValue", label: "Balance value", kind: "money", value: (r) => r.closeValue },
    { id: "rate", label: "Rate", kind: "rate", value: (r) => r.rate },
    { id: "receiptCost", label: "Receipt cost", kind: "rate", value: (r) => r.receiptCost },
    { id: "balanceRate", label: "Balance rate", kind: "rate", off: true, value: (r) => r.balanceRate },
  ];
  return [...qty.slice(0, at + 1), ...money, ...qty.slice(at + 1)];
}
