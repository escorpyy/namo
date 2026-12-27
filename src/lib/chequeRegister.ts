// The Cheque Register's columns, filters, grouping and totals. All of it works on the rows already loaded in the browser.
import type { ChequeRow } from "../api";
import { dueText, type ChequeDirection } from "../../shared/cheque";
import { adToBs } from "./nepaliDate";
import { fmtMinor, minor } from "./ledgerReportLayout";
import { monthOf, type Filters, type Sort } from "./purchaseRegister";

export type ColumnKind = "seq" | "date" | "text" | "money";
export type ChequeColumn = { id: string; label: string; kind: ColumnKind; value: (r: ChequeRow) => string; sortBy?: (r: ChequeRow) => string };

export const NOT_SET = "Not set";
export const FOLLOW_UP = "Needs follow-up";
export const titleCase = (s: string) => (s ? s[0] + s.slice(1).toLowerCase() : "");
export const isOpen = (r: ChequeRow) => r.status === "PENDING" || r.status === "DEPOSITED" || r.status === "PARTIAL";
/** What is still to be paid on the cheque, as a plain decimal. */
export const balanceOf = (r: ChequeRow) => { const n = minor(r.amount) - minor(r.paid); return n > 0n ? `${n / 100n}.${String(n % 100n).padStart(2, "0")}` : "0.00"; };
export const needsFollowUp = (r: ChequeRow, today: string) => r.status === "BOUNCED" || (isOpen(r) && r.chequeDate < today);
const holder: Record<string, string> = { I: "Individual", F: "Firm" };

// Nepali fiscal year of a date (starts in Shrawan, BS month 4), as 2083/84.
export const fyOf = (ad: string) => {
  const [y, m] = (adToBs(ad) ?? "").split("-").map(Number);
  if (!y) return "";
  const start = m >= 4 ? y : y - 1;
  return `${start}/${String(start + 1).slice(-2)}`;
};

export function chequeColumns(direction: ChequeDirection, calendar: "BS" | "AD", today: string): ChequeColumn[] {
  const date = (v: string) => (calendar === "BS" ? (adToBs(v) ?? v).replace(/-/g, ".") : v);
  const text = (id: string, label: string, value: (r: ChequeRow) => string | null | undefined): ChequeColumn => ({ id, label, kind: "text", value: (r) => value(r) ?? "" });
  const day = (id: string, label: string, value: (r: ChequeRow) => string): ChequeColumn => ({ id, label, kind: "date", value: (r) => date(value(r)), sortBy: value });
  const money = (id: string, label: string, value: (r: ChequeRow) => string): ChequeColumn => ({ id, label, kind: "money", value });

  const seq: ChequeColumn = { id: "seq", label: "Seq no", kind: "seq", value: () => "" };
  const fy = text("fy", "FY", (r) => fyOf(r.chequeDate));
  const voucher = text("voucherNo", "Voucher no.", (r) => r.voucherNo);
  const paid = money("paid", "Paid", (r) => r.paid), balance = money("balance", "Balance", balanceOf);
  const refNo = text("refNo", "Reference no.", (r) => r.refNo);
  const issuer = text("issuerName", direction === "RECEIVED" ? "Cheque issuer name" : "Payee name", (r) => r.issuerName);
  const holderType = text("issuerType", "I/F", (r) => holder[r.issuerType]);
  const party = text("party", "Party name", (r) => r.party);
  const status = text("status", "Status", (r) => titleCase(r.status));
  const statusDate = day("statusDate", "Status date", (r) => r.statusDate);
  const tail = [
    text("agent", "Agent", (r) => r.agent),
    text("remarks", "Other details", (r) => r.remarks),
    { ...text("due", "Due", (r) => (isOpen(r) ? dueText(r.chequeDate, today) : "")), sortBy: (r: ChequeRow) => (isOpen(r) ? r.chequeDate : "") },
  ];

  return direction === "RECEIVED"
    ? [seq, fy, voucher, status, statusDate, refNo, issuer, holderType, text("drawerBank", "Bank name", (r) => r.drawerBank), text("chequeNumber", "Cheque no.", (r) => r.chequeNumber),
      day("chequeDate", "Cheque date", (r) => r.chequeDate), party, money("amount", "Cheque amount", (r) => r.amount), paid, balance, ...tail,
      text("bank", "Deposit bank", (r) => r.bank)]
    : [seq, fy, voucher, status, statusDate, refNo, day("chequeDate", "Date", (r) => r.chequeDate), text("bank", "Bank", (r) => r.bank),
      text("instrument", "Type", (r) => (r.instrument === "IPS" ? "IPS" : "Cheque")), text("chequeNumber", "Cheque / ref", (r) => r.chequeNumber), party, issuer, holderType,
      money("amount", "Amount", (r) => r.amount), money("fee", "Fee", (r) => r.fee), paid, balance, ...tail];
}

export type Dimension = { id: string; label: string; value: (r: ChequeRow) => string };
export function chequeDimensions(direction: ChequeDirection, calendar: "BS" | "AD", today: string): Dimension[] {
  const d = (id: string, label: string, value: (r: ChequeRow) => string | null | undefined): Dimension => ({ id, label, value: (r) => value(r) || NOT_SET });
  return [
    d("status", "Status", (r) => titleCase(r.status)),
    d("party", "Party", (r) => r.party),
    d("bank", direction === "RECEIVED" ? "Deposit bank" : "Our bank", (r) => r.bank),
    ...(direction === "RECEIVED" ? [d("drawerBank", "Cheque's bank", (r) => r.drawerBank)] : [d("instrument", "Type", (r) => (r.instrument === "IPS" ? "IPS" : "Cheque"))]),
    d("agent", "Agent", (r) => r.agent),
    d("month", "Month", (r) => monthOf(r.chequeDate, calendar)),
    d("issuerType", "Individual / Firm", (r) => holder[r.issuerType]),
    d("followUp", "Follow-up", (r) => (needsFollowUp(r, today) ? FOLLOW_UP : "No follow-up")),
  ];
}

/** Period is on the cheque date; an empty end is open. Every dimension with ticks has to match. */
export function filterCheques(rows: ChequeRow[], o: { from: string; to: string; filters: Filters; search: string; dimensions: Dimension[] }): ChequeRow[] {
  const active = o.dimensions.filter((d) => o.filters[d.id]?.length);
  const needle = o.search.trim().toLowerCase();
  return rows.filter((r) => (!o.from || r.chequeDate >= o.from) && (!o.to || r.chequeDate <= o.to)
    && active.every((d) => o.filters[d.id].includes(d.value(r)))
    && (!needle || [r.party, r.chequeNumber, r.drawerBank, r.bank, r.voucherNo, r.refNo, r.issuerName, r.agent, r.amount].join(" ").toLowerCase().includes(needle)));
}

export function sortCheques(rows: ChequeRow[], sort: Sort, columns: ChequeColumn[]): ChequeRow[] {
  const c = sort && columns.find((x) => x.id === sort.id);
  if (!c) return rows;
  const by = c.sortBy ?? c.value;
  return rows.slice().sort((a, b) => sort!.dir * by(a).localeCompare(by(b), undefined, { numeric: true }));
}

export const sumOf = (rows: ChequeRow[], column: ChequeColumn) => fmtMinor(rows.reduce((n, r) => n + minor(column.value(r) || "0"), 0n));

export type ChequeEntry = { kind: "group" | "subtotal"; level: number; label: string; key: string; rows: ChequeRow[] } | { kind: "row"; row: ChequeRow };
export function layoutCheques(rows: ChequeRow[], o: { levels: Dimension[]; totalsOnly: boolean; below: boolean }): ChequeEntry[] {
  const walk = (list: ChequeRow[], level: number, path: string): ChequeEntry[] => {
    const dimension = o.levels[level];
    if (!dimension) return o.totalsOnly && o.levels.length ? [] : list.map((row) => ({ kind: "row", row }));
    const by = new Map<string, ChequeRow[]>();
    for (const r of list) { const v = dimension.value(r); const g = by.get(v); if (g) g.push(r); else by.set(v, [r]); }
    return [...by].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })).flatMap(([label, members]): ChequeEntry[] => {
      const key = `${path}/${label}`, head = { level, label, key, rows: members };
      const inner = walk(members, level + 1, key);
      return [{ kind: "group", ...head }, ...inner, ...(o.below && inner.length ? [{ kind: "subtotal" as const, ...head }] : [])];
    });
  };
  return walk(rows, 0, "");
}

/** Columns ticked "stack" share the cell of the shown column before them. */
export function stackColumns<T extends { id: string }>(visible: T[], stacked: string[]): T[][] {
  return visible.reduce<T[][]>((cells, c) => {
    if (cells.length && stacked.includes(c.id)) cells[cells.length - 1].push(c);
    else cells.push([c]);
    return cells;
  }, []);
}
