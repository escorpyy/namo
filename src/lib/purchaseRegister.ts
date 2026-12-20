// The Purchase Register's rows: one per item line, then filtered, searched, grouped, totalled, sorted and arranged in the browser.
import type { PRegister } from "../api";
import { toCents } from "../../shared/decimal";
import { adToBs } from "./nepaliDate";

export const PURCHASE_TYPES: Record<string, string> = {
  GOODS_PURCHASE_OTHERS: "Goods · Other", GOODS_PURCHASE_CAPITAL: "Goods · Capital",
  SERVICE_PURCHASE_OTHERS: "Service · Other", SERVICE_PURCHASE_CAPITAL: "Service · Capital",
};
export const STATES: Record<string, string> = { DRAFT: "Draft", POSTED: "Posted", REVERSED: "Reversed", REVERSAL: "Reversal", RETURN: "Purchase return" };
export const NOT_SET = "Not set";
export const BS_MONTHS = ["Baisakh", "Jestha", "Ashadh", "Shrawan", "Bhadra", "Ashwin", "Kartik", "Mangsir", "Poush", "Magh", "Falgun", "Chaitra"];
const AD_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Everything the register can be grouped or filtered by. `more` ones sit under "More". */
export const DIMENSIONS: { id: string; label: string; more?: boolean; filterOnly?: boolean }[] = [
  { id: "vendor", label: "Vendor" }, { id: "subLedger", label: "Sub ledger" }, { id: "area", label: "Area" }, { id: "subArea", label: "Sub area" }, { id: "agent", label: "Agent" },
  { id: "productGroup", label: "Product group" }, { id: "productSubGroup", label: "Product sub group" }, { id: "product", label: "Product" }, { id: "stockCategory", label: "Stock category" },
  { id: "month", label: "Month" }, { id: "state", label: "Status" }, { id: "branch", label: "Branch" }, { id: "bill", label: "Bill" },
  { id: "accountGroup", label: "Account group", more: true }, { id: "accountSubGroup", label: "Account sub group", more: true },
  { id: "productType", label: "Product type", more: true }, { id: "unit", label: "Unit", more: true }, { id: "hsn", label: "HSN code", more: true }, { id: "location", label: "Location", more: true },
  { id: "purchaseType", label: "Purchase class", more: true }, { id: "type", label: "Invoice type", more: true }, { id: "term", label: "Purchase term", more: true, filterOnly: true }, { id: "tds", label: "TDS", more: true },
];
export const dimensionLabel = (id: string) => DIMENSIONS.find((d) => d.id === id)?.label ?? id;
// ticks inside one family add together (a whole group plus two other products); different families narrow each other
const FAMILIES = [["productGroup", "productSubGroup", "product"], ["area", "subArea"]];

export type RegisterRow = {
  key: string; billId: number | null; date: string | null; billNo: string; invDate: string | null; invNo: string; vendor: string; pan: string;
  product: string; unit: string; qty: number | null; rate: number | null; basic: number; net: number; terms: Record<string, number>;
  subLedger: string; agent: string; type: string; purchaseType: string; state: string; bills: number;
  dims: Record<string, string | string[]>;
};
export type RegisterColumn = { id: string; label: string; kind: "seq" | "date" | "text" | "qty" | "money"; off?: boolean; value: (r: RegisterRow) => string | number | null };

const signed = (v: string) => (v.startsWith("-") ? -Number(toCents(v.slice(1))) : Number(toCents(v))) / 100;
export const addUp = (values: number[]) => values.reduce((a, v) => a + Math.round(v * 100), 0) / 100;

export function monthOf(ad: string, calendar: "BS" | "AD"): string {
  const d = calendar === "BS" ? adToBs(ad) ?? ad : ad;
  const [y, m] = d.split("-");
  return `${y}-${m} ${(calendar === "BS" ? BS_MONTHS : AD_MONTHS)[Number(m) - 1]}`;
}

export function registerRows(data: PRegister, calendar: "BS" | "AD"): RegisterRow[] {
  return data.rows.flatMap((b) => {
    const state = STATES[b.state as string] ?? String(b.state);
    const vendor = `${b.vendorName} (${b.vendorCode})`;
    const within = (parent: string | null, child: string | null) => (child ? `${parent} › ${child}` : NOT_SET);
    return b.lines.map((l): RegisterRow => {
      const s = b.sign;
      return {
        key: `${b.id}:${l.id}`, billId: b.id, date: b.invoiceDate as string, billNo: b.invoiceNumber as string, invDate: b.vendorInvoiceDate, invNo: (b.vendorInvoiceNo as string | null) ?? "",
        vendor: b.vendorName, pan: b.pan ?? "", subLedger: (b.subLedgerName as string | null) ?? "", agent: (b.agentName as string | null) ?? "",
        type: b.invoiceType === "IMPORT" ? "Import" : "Local", purchaseType: PURCHASE_TYPES[b.purchaseType as string] ?? String(b.purchaseType), state, bills: 1,
        product: l.productName, unit: l.unit, qty: s * Number(l.qty), rate: Number(l.rate), basic: s * signed(l.basic), net: s * signed(l.net),
        terms: Object.fromEntries(Object.entries(l.terms).map(([id, v]) => [id, s * signed(v)])),
        dims: {
          vendor, subLedger: (b.subLedgerName as string | null) || NOT_SET, area: b.area ?? NOT_SET, subArea: within(b.area, b.subArea), agent: (b.agentName as string | null) || NOT_SET,
          productGroup: l.productGroup, productSubGroup: within(l.productGroup, l.productSubGroup), product: `${l.productName} (${l.productCode})`, stockCategory: l.stockCategory ?? NOT_SET,
          month: monthOf(b.invoiceDate as string, calendar), state, branch: b.branchName, bill: `${b.invoiceNumber} · ${b.branchName} · ${b.fiscalYear}`,
          accountGroup: b.accountGroup ?? NOT_SET, accountSubGroup: within(b.accountGroup, b.accountSubGroup), productType: l.productType, unit: l.unit, hsn: l.hsn || NOT_SET, location: l.location ?? NOT_SET,
          purchaseType: PURCHASE_TYPES[b.purchaseType as string] ?? String(b.purchaseType), type: b.invoiceType === "IMPORT" ? "Import" : "Local", tds: b.tdsApplicable ? "TDS applicable" : "No TDS",
          term: Object.keys(l.terms).map((id) => data.termColumns.find((t) => String(t.id) === id)?.name ?? id),
        },
      };
    });
  });
}

export type Filters = Record<string, string[]>;
export function filterRows(rows: RegisterRow[], filters: Filters, search: string): RegisterRow[] {
  const active = Object.keys(filters).filter((id) => filters[id].length);
  const groups = [...FAMILIES.map((f) => f.filter((id) => active.includes(id))).filter((f) => f.length), ...active.filter((id) => !FAMILIES.some((f) => f.includes(id))).map((id) => [id])];
  const has = (r: RegisterRow, id: string) => [r.dims[id]].flat().some((v) => filters[id].includes(v));
  const needle = search.trim().toLowerCase();
  return rows.filter((r) => groups.every((g) => g.some((id) => has(r, id)))
    && (!needle || [r.billNo, r.invNo, r.vendor, r.pan, r.product].some((v) => v.toLowerCase().includes(needle))));
}

const TEXT_KEYS = ["date", "billNo", "invDate", "invNo", "vendor", "pan", "product", "subLedger", "agent", "type", "purchaseType", "state"] as const;
/** One row standing for many: what they share is kept, amounts are added, rate is the average (basic ÷ qty). */
export function collapse(rows: RegisterRow[], key: string): RegisterRow {
  const first = rows[0];
  const shared = Object.fromEntries(TEXT_KEYS.map((k) => [k, rows.every((r) => r[k] === first[k]) ? first[k] : k === "date" || k === "invDate" ? null : ""])) as Pick<RegisterRow, (typeof TEXT_KEYS)[number]>;
  const billIds = new Set(rows.map((r) => r.billId));
  const items = new Set(rows.map((r) => r.dims.product));
  const basic = addUp(rows.map((r) => r.basic));
  // quantities are added even across units; the unit then says "Mixed"
  const qty = rows.reduce((a, r) => a + (r.qty ?? 0), 0);
  const ids = [...new Set(rows.flatMap((r) => Object.keys(r.terms)))];
  return {
    ...shared, key, billId: billIds.size === 1 ? first.billId : null, bills: billIds.size,
    product: shared.product || `${items.size} products`, unit: rows.every((r) => r.unit === first.unit) ? first.unit : "Mixed",
    qty, rate: qty ? basic / qty : null, basic, net: addUp(rows.map((r) => r.net)),
    terms: Object.fromEntries(ids.map((id) => [id, addUp(rows.map((r) => r.terms[id] ?? 0))])), dims: first.dims,
  };
}

export type Sort = { id: string; dir: 1 | -1 } | null;
function compare(a: string | number | null, b: string | number | null) {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a ?? "").localeCompare(String(b ?? ""), undefined, { numeric: true });
}
export function sortRows<T>(items: T[], row: (item: T) => RegisterRow, sort: Sort, columns: RegisterColumn[]): T[] {
  const column = sort && columns.find((c) => c.id === sort.id);
  return column ? items.slice().sort((a, b) => sort!.dir * compare(column.value(row(a)), column.value(row(b)))) : items;
}

export type Entry = { kind: "group" | "subtotal"; level: number; label: string; key: string; row: RegisterRow } | { kind: "row"; row: RegisterRow };
type Options = { levels: string[]; totalsOnly: boolean; sort: Sort; order: string[]; columns: RegisterColumn[]; totalsPlacement?: "above" | "below" };

/** What the table shows, top to bottom. With totals only, each innermost group is one row. */
export function layout(rows: RegisterRow[], o: Options): Entry[] {
  const walk = (list: RegisterRow[], level: number, path: string): Entry[] => {
    if (level >= o.levels.length) return arrange(sortRows(list, (r) => r, o.sort, o.columns), o.order).map((row) => ({ kind: "row", row }));
    const by = new Map<string, RegisterRow[]>();
    for (const r of list) { const v = [r.dims[o.levels[level]]].flat().join(", "); const g = by.get(v); if (g) g.push(r); else by.set(v, [r]); }
    let groups = [...by].sort((a, b) => compare(a[0], b[0])).map(([label, members]) => ({ label, members, key: `${path}/${label}`, row: collapse(members, `${path}/${label}`) }));
    groups = sortRows(groups, (g) => g.row, o.sort, o.columns);
    if (o.totalsOnly && level === o.levels.length - 1) {
      // the group's own name goes in front of its sibling rows: arrange them like rows
      return arrange(groups.map((g) => g.row), o.order).map((row) => ({ kind: "row", row }));
    }
    return groups.flatMap((g): Entry[] => o.totalsPlacement === "above"
      ? [{ kind: "group", level, label: g.label, key: g.key, row: g.row }, ...walk(g.members, level + 1, g.key)]
      : [{ kind: "group", level, label: g.label, key: g.key, row: g.row }, ...walk(g.members, level + 1, g.key), { kind: "subtotal", level, label: g.label, key: g.key, row: g.row }]);
  };
  return walk(rows, 0, "");
}

export function registerColumns(termColumns: PRegister["termColumns"], rows: RegisterRow[]): RegisterColumn[] {
  const sign = (id: number) => {
    const values = rows.map((r) => r.terms[id] ?? 0);
    const plus = values.some((v) => v > 0), minus = values.some((v) => v < 0);
    return plus && minus ? " (±)" : minus ? " (−)" : plus ? " (+)" : "";
  };
  return [
    { id: "seq", label: "Seq no", kind: "seq", value: () => null },
    { id: "date", label: "Date", kind: "date", value: (r) => r.date },
    { id: "billNo", label: "Bill no", kind: "text", value: (r) => r.billNo },
    { id: "invDate", label: "Inv date", kind: "date", value: (r) => r.invDate },
    { id: "invNo", label: "Inv no", kind: "text", value: (r) => r.invNo },
    { id: "vendor", label: "Vendor name", kind: "text", value: (r) => r.vendor },
    { id: "pan", label: "PAN no", kind: "text", value: (r) => r.pan },
    { id: "product", label: "Product", kind: "text", value: (r) => r.product },
    { id: "unit", label: "Unit", kind: "text", value: (r) => r.unit },
    { id: "qty", label: "Qty", kind: "qty", value: (r) => r.qty },
    { id: "rate", label: "Rate", kind: "qty", value: (r) => r.rate },
    { id: "basic", label: "Basic amount", kind: "money", value: (r) => r.basic },
    ...termColumns.map((t): RegisterColumn => ({ id: `term:${t.id}`, label: `${t.name}${sign(t.id)}`, kind: "money", value: (r) => r.terms[t.id] ?? 0 })),
    { id: "net", label: "Net amount", kind: "money", value: (r) => r.net },
    { id: "subLedger", label: "Sub-ledger", kind: "text", off: true, value: (r) => r.subLedger },
    { id: "agent", label: "Agent", kind: "text", off: true, value: (r) => r.agent },
    { id: "type", label: "Invoice type", kind: "text", off: true, value: (r) => r.type },
    { id: "purchaseType", label: "Purchase class", kind: "text", off: true, value: (r) => r.purchaseType },
    { id: "state", label: "Status", kind: "text", value: (r) => r.state },
  ];
}

/** Rows in the arranged order; rows the arrangement does not know keep their place at the end. */
export function arrange(rows: RegisterRow[], order: string[]): RegisterRow[] {
  if (!order.length) return rows;
  const at = new Map(order.map((key, i) => [key, i]));
  return rows.slice().sort((a, b) => (at.get(a.key) ?? order.length) - (at.get(b.key) ?? order.length));
}

/** The new order after giving `key` the sequence number `seq` (1-based, kept inside the list). */
export function moveTo(rows: RegisterRow[], key: string, seq: number): string[] {
  const keys = rows.map((r) => r.key);
  const from = keys.indexOf(key);
  if (from < 0 || !Number.isFinite(seq)) return keys;
  const to = Math.min(Math.max(Math.trunc(seq), 1), keys.length) - 1;
  keys.splice(to, 0, ...keys.splice(from, 1));
  return keys;
}
