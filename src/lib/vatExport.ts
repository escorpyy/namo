import { VAT_LAYOUTS, columnsOf, partsOf, type VatAmount, type VatBook, type VatRegisterReport } from "../../shared/vatRegister";
import { columnName, type XCell, type XSheet } from "./xlsx";
import { bsDot, type VatPeriod } from "./vatPeriod";

export const taxpayerLine = (report: VatRegisterReport, period: Pick<VatPeriod, "year" | "month">) =>
  `करदाता दर्ता नं (PAN) : ${report.company.pan || "…………"}        करदाताको नाम: ${report.company.name}        साल    ${period.year}      कर अवधि: ${period.month}`;

/** One register as a sheet laid out like the owner's format: title, rule, taxpayer line, two heading rows, rows, totals. */
export function registerSheet(report: VatRegisterReport, book: VatBook, period: VatPeriod): XSheet {
  const layout = VAT_LAYOUTS[book], columns = columnsOf(book), data = report.books[book];
  const last = columnName(columns.length - 1);
  const wide = (v: string, s: XCell["s"]): XCell[] => [{ v, s }];
  const top: (XCell | null)[] = [], sub: (XCell | null)[] = [];
  const merges = [1, 2, 3, 4].map((r) => `A${r}:${last}${r}`);
  let at = 0;
  for (const g of layout.groups) {
    const n = g.columns.length;
    g.columns.forEach((c, i) => {
      top[at + i] = { v: i === 0 ? g.label ?? c.label : "", s: "head" };
      sub[at + i] = { v: g.label ? c.label : "", s: "head" };
    });
    if (!g.label) merges.push(`${columnName(at)}5:${columnName(at)}6`);
    else if (n > 1) merges.push(`${columnName(at)}5:${columnName(at + n - 1)}5`);
    at += n;
  }
  const FIRST = 7;
  const letter = new Map(columns.map((c, i) => [c.key, columnName(i)]));
  const body = data.rows.map((row, r): XCell[] => columns.map((c) => {
    if (c.key === "total") return { f: partsOf(book).map((k) => `${letter.get(k)}${FIRST + r}`).join("+"), v: Number(row.total), s: "money" };
    if (c.kind === "money") return Number(row[c.key]) ? { v: Number(row[c.key]), s: "money" } : { s: "money" };
    if (c.kind === "qty") return row.qty ? { v: Number(row.qty), s: "qty" } : { s: "qty" };
    return { v: c.kind === "date" ? bsDot(row[c.key]) : row[c.key], s: "text" };
  }));
  const totalRow: XCell[] = columns.map((c, i) => {
    if (c.kind !== "money") return { v: i === 0 ? "जम्मा" : "", s: "totalText" };
    const value = Number(data.totals[c.key as VatAmount]);
    return body.length ? { f: `SUM(${columnName(i)}${FIRST}:${columnName(i)}${FIRST + body.length - 1})`, v: value, s: "totalMoney" } : { v: value, s: "totalMoney" };
  });
  return {
    name: layout.sheet, widths: columns.map((c) => c.width), merges, heights: { 5: 30, 6: 44 },
    rows: [wide(layout.title, "title"), wide(layout.rule, "center"), [], wide(taxpayerLine(report, period), "info"), top, sub, ...body, totalRow],
  };
}
