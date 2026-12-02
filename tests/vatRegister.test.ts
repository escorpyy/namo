import { describe, expect, it } from "vitest";
import { columnsOf, partsOf, VAT_AMOUNTS, VAT_BOOKS, type VatRegisterReport } from "../shared/vatRegister";
import { bsDot, vatPeriods } from "../src/lib/vatPeriod";
import { registerSheet } from "../src/lib/vatExport";
import { buildXlsx, columnName } from "../src/lib/xlsx";

describe("VAT register periods and layout", () => {
  const periods = vatPeriods("2025-07-17", "2026-07-16"); // 2082/83

  it("gives the twelve BS months of the fiscal year, back to back, then the whole year", () => {
    expect(periods).toHaveLength(13);
    expect(periods[0]).toMatchObject({ label: "Shrawan 2082", from: "2025-07-17" });
    expect(periods[11]).toMatchObject({ label: "Ashadh 2083", to: "2026-07-16" });
    for (let i = 1; i < 12; i++) expect(Date.parse(periods[i].from) - Date.parse(periods[i - 1].to)).toBe(86400000);
    expect(periods[12]).toMatchObject({ month: "Whole year", from: "2025-07-17", to: "2026-07-16" });
  });

  it("prints dates in BS with dots", () => expect(bsDot("2025-07-17")).toBe("2082.04.01"));

  it("has the column count of each of the owner's formats", () => {
    expect(VAT_BOOKS.map((b) => columnsOf(b).length)).toEqual([12, 13, 11, 16]);
    expect(partsOf("purchase")).toEqual(["exempt", "taxable", "tax", "importValue", "importTax", "capitalValue", "capitalTax"]);
  });

  it("lays a sheet out like the format, with the total as a formula", () => {
    const zero = Object.fromEntries(VAT_AMOUNTS.map((k) => [k, "0.00"]));
    const row = { ...zero, total: "113.00", taxable: "100.00", tax: "13.00", date: "2025-07-17", invoiceNo: "1", declarationNo: "", partyName: "A & B <Co>", pan: "123456789", item: "", qty: "", unit: "", country: "", exportDeclarationNo: "", exportDeclarationDate: "" };
    const book = { rows: [row], totals: { ...zero, total: "113.00", taxable: "100.00", tax: "13.00" }, warnings: [] };
    const report = { company: { name: "XYZ", pan: "111111111" }, from: "", to: "", books: { sales: book, purchase: book, salesReturn: book, purchaseReturn: book }, summary: {} } as unknown as VatRegisterReport;
    const sheet = registerSheet(report, "purchase", periods[0]);
    expect(sheet.merges).toEqual(expect.arrayContaining(["A1:M1", "A4:M4", "A5:E5", "F5:F6", "G5:G6", "H5:I5", "J5:K5", "L5:M5"]));
    expect(sheet.rows[6][5]).toMatchObject({ f: "G7+H7+I7+J7+K7+L7+M7", v: 113 });
    expect(registerSheet(report, "salesReturn", periods[0]).merges).toEqual(expect.arrayContaining(["A5:G5", "H5:H6", "I5:I6", "J5:K5"]));
    expect(Buffer.from(buildXlsx([sheet])).toString("utf8")).toContain("A &amp; B &lt;Co&gt;");
  });

  it("names columns past Z", () => expect([0, 25, 26, 27].map(columnName)).toEqual(["A", "Z", "AA", "AB"]));
});
