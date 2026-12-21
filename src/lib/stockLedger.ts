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

/** STOCK MOVEMENT: what moved the stock. Every ledger line falls in exactly one kind, so opening + the kinds = closing. A reversal counts with the document it
 *  reverses (a reversed purchase bill is a negative purchase); a purchase return is its own kind, as the bill it is booked on says "Purchase return". */
export const MOVEMENT_KINDS: { id: string; label: string }[] = [
  { id: "purchase", label: "Purchases" }, { id: "purchaseReturn", label: "Purchase returns" }, { id: "sale", label: "Sales" }, { id: "saleReturn", label: "Sales returns" },
  { id: "transfer", label: "Transfers" }, { id: "adjustment", label: "Adjustments" }, { id: "physical", label: "Physical count" },
  { id: "issue", label: "Issues and consumption" }, { id: "production", label: "Finished goods" }, { id: "openingStock", label: "Opening stock" }, { id: "other", label: "Other" },
];
const KIND_OF_DOCUMENT: Record<string, string> = {
  "Purchase bill": "purchase", "Purchase bill reversal": "purchase", "Purchase challan": "purchase", "Purchase return": "purchaseReturn",
  "Sales invoice": "sale", "Sales invoice reversal": "sale", "Sales challan": "sale", "Sales return": "saleReturn",
  "Stock transfer": "transfer", "Stock adjustment": "adjustment", "Physical stock": "physical",
  "Stock issue": "issue", "Stock consumption": "issue", "Stock issue return": "issue", "Finished goods receipt": "production", "Opening stock": "openingStock",
};
export const movementKindOf = (docLabel: string) => KIND_OF_DOCUMENT[docLabel] ?? "other";
// ticks inside one family add together (a whole group plus two other products); different families narrow each other
const FAMILIES = [["productGroup", "productSubGroup", "product"]];

export const addUp = (values: number[]) => values.reduce((a, v) => a + Math.round(v * 100), 0) / 100;
const addQty = (values: number[]) => values.reduce((a, v) => a + Math.round(v * 1e6), 0) / 1e6;

export type LedgerRow = {
  key: string; kind: "OPENING" | "MOVEMENT" | "GROUP"; date: string | null; code: string; product: string; unit: string;
  docLabel: string; docNo: string; docId: number | null; screen: string | null; party: string; location: string; batch: string;
  /** a group: the stock before its first line, or null when its lines do not form an unbroken run of the ledger (a filter hid some) */ openQty: number | null; inQty: number; outQty: number;
  /** the stock after this line (a group: after its last line, or null as for openQty); null on an opening balance line */ closeQty: number | null;
  /** this location + batch's own balance after the line */ bucketQty: number | null;
  // value mode (zero / null when the report was loaded without values)
  openValue: number | null; inValue: number; outValue: number; closeValue: number | null;
  openRate: number | null; inRate: number | null; outRate: number | null; balanceRate: number | null; receiptCost: number | null; missingCost: boolean;
  lines: number;
  /** quantity moved by each kind of movement (signed: out is negative); empty on an opening balance. See MOVEMENT_KINDS. */ moves: Record<string, number>;
  dims: Record<string, string>;
  // where the line sits, so a group can tell its opening and closing from the real running balances (see balances())
  productId: number; bucket: string; /** 0 on an opening balance, then 1, 2, 3 .. along this location + batch */ step: number; /** 1, 2, 3 .. along the whole product */ pstep: number;
  /** the location + batch balance before this line, and the product's value before it (movements only) */ bucketBefore: number | null; valueBefore: number | null;
};
export type LedgerColumn = { id: string; label: string; kind: "date" | "text" | "qty" | "money" | "rate"; off?: boolean; value: (r: LedgerRow) => string | number | null };

const num = (v: string | null | undefined) => (v === null || v === undefined || v === "" ? null : Number(v));

export function ledgerRows(data: StockLedgerResult, calendar: "BS" | "AD"): LedgerRow[] {
  // the server sends each product's lines in order: its opening balances, then its movements by date
  const place = (r: StockLedgerResult["rows"][number]) => `${r.productId}|${r.locationId ?? 0}|${r.batchNo ?? ""}`;
  const stepOf = new Map<string, number>(), pstepOf = new Map<number, number>();
  return data.rows.map((r): LedgerRow => {
    const qty = Number(r.qty), opening = r.kind === "OPENING", value = Number(r.value ?? 0);
    const bucket = place(r);
    const step = opening ? 0 : (stepOf.get(bucket) ?? 0) + 1, pstep = opening ? 0 : (pstepOf.get(r.productId) ?? 0) + 1;
    if (!opening) { stepOf.set(bucket, step); pstepOf.set(r.productId, pstep); }
    const location = r.location ?? (r.locationId === null ? "No location" : "Location " + r.locationId);
    return {
      key: r.key, kind: r.kind, date: r.date, code: r.code, product: r.product, unit: r.unit,
      docLabel: r.docLabel, docNo: r.docNo, docId: r.docId, screen: r.screen, party: r.party, location, batch: r.batchNo ?? "",
      openQty: Number(r.openQty), inQty: qty > 0 ? qty : 0, outQty: qty < 0 ? -qty : 0, closeQty: num(r.balanceQty), bucketQty: num(r.bucketQty),
      openValue: Number(r.openValue ?? 0), inValue: qty > 0 ? value : 0, outValue: qty < 0 ? -value : 0, closeValue: num(r.balanceValue),
      openRate: Number(r.openQty) > 0 && Number(r.openValue ?? 0) > 0 ? Number(r.openValue) / Number(r.openQty) : null,
      inRate: qty > 0 ? num(r.rate) : null, outRate: qty < 0 ? num(r.rate) : null,
      balanceRate: num(r.balanceRate), receiptCost: num(r.receiptCost), missingCost: !!r.missingCost, lines: 1,
      moves: opening ? {} : { [movementKindOf(r.docLabel)]: qty },
      productId: r.productId, bucket, step, pstep,
      bucketBefore: opening || r.bucketQty === null ? null : Number(r.bucketQty) - qty,
      valueBefore: opening || r.balanceValue === null || r.balanceValue === undefined ? null : Number(r.balanceValue) - value,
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

/** Opening and closing of a set of lines, taken from the ledger's own running balances (so a month, a document type or a party shows the stock
 *  that really stood at its start and end, not just its movement). Quantity is read per location + batch, value per product (value has no
 *  location of its own, so it is left out when the lines are split by location or batch: `splitBuckets`). A figure is null when the lines are
 *  not an unbroken run of the ledger (a filter hid a line between them), because then opening + in - out would not be the closing. */
export function balances(rows: LedgerRow[], splitBuckets = false) {
  const byBucket = new Map<string, LedgerRow[]>(), byProduct = new Map<number, LedgerRow[]>();
  for (const r of rows) {
    (byBucket.get(r.bucket) ?? byBucket.set(r.bucket, []).get(r.bucket)!).push(r);
    (byProduct.get(r.productId) ?? byProduct.set(r.productId, []).get(r.productId)!).push(r);
  }
  const moves = (list: LedgerRow[], by: "step" | "pstep") => list.filter((r) => r.kind === "MOVEMENT").sort((a, b) => a[by] - b[by]);
  const unbroken = (list: LedgerRow[], by: "step" | "pstep") => list.every((r, i) => i === 0 || r[by] === list[i - 1][by] + 1);

  let openQty: number | null = 0, closeQty: number | null = 0;
  for (const list of byBucket.values()) {
    const m = moves(list, "step");
    if (!m.length) { const o = list.reduce((a, r) => a + r.openQty!, 0); openQty += o; closeQty += o; continue; }
    if (!unbroken(m, "step") || m[0].bucketBefore === null || m[m.length - 1].closeQty === null) { openQty = closeQty = null; break; }
    openQty! += m[0].bucketBefore; closeQty! += m[m.length - 1].bucketQty!;
  }
  const valued = !splitBuckets && rows.some((r) => r.closeValue !== null || r.openValue !== 0 || r.inValue !== 0 || r.outValue !== 0);
  let openValue: number | null = valued ? 0 : null, closeValue: number | null = valued ? 0 : null;
  if (valued) for (const [, list] of byProduct) {
    const m = moves(list, "pstep");
    if (!m.length) { const o = list.reduce((a, r) => a + (r.openValue ?? 0), 0); openValue! += o; closeValue! += o; continue; }
    if (!unbroken(m, "pstep") || m[0].valueBefore === null || m[m.length - 1].closeValue === null) { openValue = closeValue = null; break; }
    openValue! += m[0].valueBefore; closeValue! += m[m.length - 1].closeValue!;
  }
  const r2 = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100), r6 = (v: number | null) => (v === null ? null : Math.round(v * 1e6) / 1e6);
  return { openQty: r6(openQty), closeQty: r6(closeQty), openValue: r2(openValue), closeValue: r2(closeValue) };
}

const sumMoves = (rows: LedgerRow[]) => {
  const out: Record<string, number> = {};
  for (const r of rows) for (const [k, v] of Object.entries(r.moves)) out[k] = addQty([out[k] ?? 0, v]);
  return out;
};

/** One row standing for many: what they share is kept, quantities and values moved are added, opening and closing come from balances(). */
export function collapse(rows: LedgerRow[], key: string, splitBuckets = false): LedgerRow {
  const first = rows[0];
  const shared = Object.fromEntries(SAME.map((k) => [k, rows.every((r) => r[k] === first[k]) ? first[k] : k === "date" ? null : ""])) as Pick<LedgerRow, (typeof SAME)[number]>;
  const inQty = addQty(rows.map((r) => r.inQty)), outQty = addQty(rows.map((r) => r.outQty));
  const inValue = addUp(rows.map((r) => r.inValue)), outValue = addUp(rows.map((r) => r.outValue));
  const products = new Set(rows.map((r) => r.dims.product));
  const b = balances(rows, splitBuckets);
  return {
    ...shared, key, kind: "GROUP", docId: rows.length === 1 ? first.docId : null, screen: rows.length === 1 ? first.screen : null,
    product: shared.product || `${products.size} products`, unit: rows.every((r) => r.unit === first.unit) ? first.unit : "Mixed",
    openQty: b.openQty, inQty, outQty, closeQty: b.closeQty, bucketQty: null, openValue: b.openValue, inValue, outValue, closeValue: b.closeValue,
    openRate: b.openValue !== null && b.openQty !== null && b.openQty > 0 && b.openValue > 0 ? b.openValue / b.openQty : null,
    inRate: inQty > 0 && inValue > 0 ? inValue / inQty : null, outRate: outQty > 0 && outValue > 0 ? outValue / outQty : null,
    balanceRate: b.closeValue !== null && b.closeQty !== null && b.closeQty > 0 && b.closeValue > 0 ? b.closeValue / b.closeQty : null, receiptCost: null, missingCost: rows.some((r) => r.missingCost),
    lines: rows.length, moves: sumMoves(rows), dims: first.dims, productId: first.productId, bucket: first.bucket, step: 0, pstep: 0, bucketBefore: null, valueBefore: null,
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

export type Entry = { kind: "group" | "subtotal"; level: number; label: string; key: string; row: LedgerRow } | { kind: "row"; row: LedgerRow };
/** `split`: the lines are cut by location or batch somewhere (a filter), so a product's value cannot be told per piece */
type Options = { levels: string[]; totalsOnly: boolean; sort: Sort; columns: LedgerColumn[]; split?: boolean; totalsPlacement?: "above" | "below" };
export const splitsBuckets = (levels: string[], filters: Filters) => levels.some((l) => l === "location" || l === "batch") || ["location", "batch"].some((id) => filters[id]?.length);

/** What the table shows, top to bottom. With totals only, each innermost group is one row. Opening balances stay first inside their group. */
export function layout(rows: LedgerRow[], o: Options): Entry[] {
  const split = o.split || o.levels.some((l) => l === "location" || l === "batch");
  const walk = (list: LedgerRow[], level: number, path: string): Entry[] => {
    if (level >= o.levels.length) return sortBy(list, (r) => r, o.sort, o.columns).map((row) => ({ kind: "row", row }));
    const by = new Map<string, LedgerRow[]>();
    for (const r of list) { const v = r.dims[o.levels[level]]; const g = by.get(v); if (g) g.push(r); else by.set(v, [r]); }
    let groups = [...by].sort((a, b) => compare(a[0], b[0])).map(([label, members]) => ({ label, members, key: `${path}/${label}`, row: collapse(members, `${path}/${label}`, split) }));
    groups = sortBy(groups, (g) => g.row, o.sort, o.columns);
    if (o.totalsOnly && level === o.levels.length - 1) return groups.map((g) => ({ kind: "row", row: g.row }));
    return groups.flatMap((g): Entry[] => o.totalsPlacement === "above"
      ? [{ kind: "group", level, label: g.label, key: g.key, row: g.row }, ...walk(g.members, level + 1, g.key)]
      : [{ kind: "group", level, label: g.label, key: g.key, row: g.row }, ...walk(g.members, level + 1, g.key), { kind: "subtotal", level, label: g.label, key: g.key, row: g.row }]);
  };
  return walk(rows, 0, "");
}

/** Stock Movement columns: opening, the net quantity of each kind of movement that happened (`kinds`: only those with a line in the period), closing.
 *  With values: opening value, value in, value out, closing value (value of each kind is not split: a product's value belongs to the whole product). */
export function movementColumns(valued: boolean, kinds: string[]): LedgerColumn[] {
  const base: LedgerColumn[] = [
    { id: "product", label: "Product", kind: "text", value: (r) => r.product },
    { id: "code", label: "Code", kind: "text", off: true, value: (r) => r.code },
    { id: "unit", label: "Unit", kind: "text", value: (r) => r.unit },
  ];
  const kindColumns = MOVEMENT_KINDS.filter((k) => kinds.includes(k.id)).map((k): LedgerColumn => ({ id: `kind:${k.id}`, label: k.label, kind: "qty", value: (r) => (r.moves[k.id] ? r.moves[k.id] : r.kind === "GROUP" ? 0 : null) }));
  const qty: LedgerColumn[] = [
    { id: "openQty", label: "Opening qty", kind: "qty", value: (r) => (r.kind === "MOVEMENT" && !r.openQty ? null : r.openQty) },
    ...kindColumns,
    { id: "inQty", label: "Total in", kind: "qty", off: true, value: (r) => (r.inQty === 0 && r.kind !== "GROUP" ? null : r.inQty) },
    { id: "outQty", label: "Total out", kind: "qty", off: true, value: (r) => (r.outQty === 0 && r.kind !== "GROUP" ? null : r.outQty) },
    { id: "closeQty", label: "Closing qty", kind: "qty", value: (r) => r.closeQty },
  ];
  if (!valued) return [...base, ...qty];
  return [...base, ...qty,
    { id: "openValue", label: "Opening value", kind: "money", value: (r) => (r.kind === "MOVEMENT" && !r.openValue ? null : r.openValue) },
    { id: "inValue", label: "Value in", kind: "money", value: (r) => (r.inValue === 0 && r.kind !== "GROUP" ? null : r.inValue) },
    { id: "outValue", label: "Value out", kind: "money", value: (r) => (r.outValue === 0 && r.kind !== "GROUP" ? null : r.outValue) },
    { id: "closeValue", label: "Closing value", kind: "money", value: (r) => r.closeValue },
  ];
}

export function ledgerColumns(valued: boolean): LedgerColumn[] {
  const base: LedgerColumn[] = [
    { id: "date", label: "Date", kind: "date", value: (r) => r.date },
    { id: "docLabel", label: "Document", kind: "text", value: (r) => r.docLabel },
    { id: "docNo", label: "Doc no", kind: "text", value: (r) => r.docNo },
    { id: "party", label: "Party", kind: "text", value: (r) => r.party },
    { id: "product", label: "Product", kind: "text", value: (r) => r.product },
    { id: "code", label: "Code", kind: "text", off: true, value: (r) => r.code },
    { id: "unit", label: "Unit", kind: "text", value: (r) => r.unit },
    { id: "location", label: "Location", kind: "text", value: (r) => r.location },
    { id: "batch", label: "Batch", kind: "text", value: (r) => r.batch },
  ];
  const quantityColumns: LedgerColumn[] = [
    { id: "openQty", label: "Opening qty", kind: "qty", value: (r) => (r.kind === "MOVEMENT" && !r.openQty ? null : r.openQty) },
    { id: "inQty", label: "In qty", kind: "qty", value: (r) => (r.inQty === 0 && r.kind !== "GROUP" ? null : r.inQty) },
    { id: "outQty", label: "Out qty", kind: "qty", value: (r) => (r.outQty === 0 && r.kind !== "GROUP" ? null : r.outQty) },
    { id: "closeQty", label: "Balance qty", kind: "qty", value: (r) => r.closeQty },
  ];
  const bucketQty: LedgerColumn = { id: "bucketQty", label: "Balance (location / batch)", kind: "qty", off: true, value: (r) => r.bucketQty };
  if (!valued) return [...base, ...quantityColumns, bucketQty];
  const measurements: LedgerColumn[] = [
    { id: "openQty", label: "Opening qty", kind: "qty", value: (r) => (r.kind === "MOVEMENT" && !r.openQty ? null : r.openQty) },
    { id: "openRate", label: "Opening rate", kind: "rate", off: true, value: (r) => r.openRate },
    { id: "openValue", label: "Opening value", kind: "money", value: (r) => (r.kind === "MOVEMENT" && !r.openValue ? null : r.openValue) },
    { id: "inQty", label: "In qty", kind: "qty", value: (r) => (r.inQty === 0 && r.kind !== "GROUP" ? null : r.inQty) },
    { id: "inRate", label: "In rate", kind: "rate", off: true, value: (r) => r.inRate },
    { id: "inValue", label: "In value", kind: "money", value: (r) => (r.inValue === 0 && r.kind !== "GROUP" ? null : r.inValue) },
    { id: "outQty", label: "Out qty", kind: "qty", value: (r) => (r.outQty === 0 && r.kind !== "GROUP" ? null : r.outQty) },
    { id: "outRate", label: "Out rate", kind: "rate", off: true, value: (r) => r.outRate },
    { id: "outValue", label: "Out value", kind: "money", value: (r) => (r.outValue === 0 && r.kind !== "GROUP" ? null : r.outValue) },
    { id: "closeQty", label: "Balance qty", kind: "qty", value: (r) => r.closeQty },
    { id: "balanceRate", label: "Balance rate", kind: "rate", value: (r) => r.balanceRate },
    { id: "closeValue", label: "Balance value", kind: "money", value: (r) => r.closeValue },
    { id: "receiptCost", label: "Receipt cost", kind: "rate", off: true, value: (r) => r.receiptCost },
  ];
  return [...base, ...measurements, bucketQty];
}
