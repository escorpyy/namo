import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RowDetail } from "../src/screens/reports/LedgerReportScreen";
import type { LedgerReportRow } from "../src/api";
import { detailShowAll, type DetailShow } from "../src/lib/ledgerReportLayout";

// The Details panel of one ledger line, drawn as static markup.
const row = (o: Partial<LedgerReportRow> = {}): LedgerReportRow => ({
  lineId: 1, voucherId: 1, generalLedgerId: 7, subLedgerId: null, d: "2025-10-14", voucherNumber: "JV-1", kind: "JOURNAL", voucherLabel: "Journal voucher", posted: true,
  postedAt: null, postedBy: null, postedByName: "Sita", remarks: null, narration: "Purchase of rice", reference: null, reversalOfId: null, hasReversal: false,
  ledgerCode: "SUP001", ledgerName: "Supplier", accountSubGroupId: null, accountSubGroupCode: null, accountSubGroupName: null, accountGroupId: 1, accountGroupCode: "G", accountGroupName: "G",
  agentId: null, agentCode: null, agentName: null, subAreaId: null, subAreaCode: null, subAreaName: null, areaId: null, areaCode: null, areaName: null,
  invoiceAgentId: null, invoiceAgentCode: null, invoiceAgentName: null, subLedgerCode: null, subLedgerName: null, debit: "0", credit: "950.00", parts: [],
  sourceNumber: "PB-1", sourceLabel: "Purchase bill", sourceScreen: "purchase-bills", sourceId: 1,
  products: [{ id: 5, code: "RICE01", description: "Basmati Rice", qty: "10.000000", unit: "KG", altQty: "2.500000", altUnit: "BAG", rate: "100.000000", amount: "1000.000000" },
    { id: 6, code: "OIL02", description: "Mustard Oil", qty: "0.125000", unit: "L", rate: "12.345678", amount: "1.54321" }],
  productIds: [5, 6], running: "0",  total: 1,
  terms: [{ name: "Trade Discount", nature: "DEDUCTIVE", amount: "100.000000" }, { name: "Freight", nature: "ADDITIVE", amount: "50.000000" }],
  docTotals: { basic: "1000.000000", terms: "-50.000000", total: "950.000000" },
  ...o,
});
const html = (o: Partial<LedgerReportRow> = {}, show?: DetailShow) => renderToStaticMarkup(createElement(RowDetail, { r: row(o), show }));
const text = (out: string) => out.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const only = (...keys: (keyof DetailShow)[]): DetailShow => ({ ...detailShowAll(false), ...Object.fromEntries(keys.map((k) => [k, true])) });

describe("ledger report Details (static render)", () => {
  it("shows each product by name only, with no code", () => {
    const out = html();
    expect(out).toContain("Basmati Rice");
    expect(out).toContain("Mustard Oil");
    expect(out).not.toContain("RICE01");
    expect(out).not.toContain("OIL02");
  });
  it("shows quantity, rate and amount with two decimals (a third decimal of a quantity and up to four of a rate only when real)", () => {
    const out = html();
    expect(out).toContain("10.00 KG");
    expect(out).toContain("2.50 BAG");
    expect(out).toContain("× 100.00");
    expect(out).toContain("1,000.00");
    expect(out).toContain("0.125 L");
    expect(out).toContain("× 12.3457");
    expect(out).not.toContain("10.000000");
    expect(out).not.toContain("1000.000000");
  });
  it("shows total, each term by name with its sign, and the net amount that matches this ledger line", () => {
    const out = html().replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(out).toContain("Total 1,000.00");
    expect(out).toContain("− Trade Discount 100.00");
    expect(out).toContain("+ Freight 50.00");
    expect(out).toContain("Net amount 950.00");
    expect(out).toContain("Matches this ledger line");
  });
  it("says when this ledger's line is only a part of the bill", () => {
    const out = html({ debit: "1000.00", credit: "0" }).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(out).toContain("Net amount 950.00");
    expect(out).toContain("This ledger line is 1,000.00, a part of the bill");
    expect(out).not.toContain("Matches this ledger line");
  });
  it("draws no net block for a line that is not a bill, or a bill with no terms", () => {
    expect(html({ products: [], terms: [], docTotals: null })).not.toContain("Net amount");
    expect(html({ terms: [], docTotals: { basic: "1000", terms: "0", total: "1000" } })).not.toContain("Net amount");
  });
  it("shows a breakup with two decimals", () => {
    expect(html({ parts: [{ narration: "a", debit: "0", credit: "900.5" }, { narration: "b", debit: "0", credit: "49.5" }] })).toContain("900.50 Cr");
  });
});

describe("ledger report Details: which fields are shown", () => {
  const full = { remarks: "Handle with care", postedAt: "2025-10-14T08:30:00.000Z", postedBy: 3, postedByName: "Sita Rai", reference: "REF-9" };
  it("shows every field when nothing was chosen (the default)", () => {
    const t = text(html(full));
    for (const label of ["Purchase bill:", "Ledger:", "Reference:", "Remarks:", "Narration:", "Status:", "Posted date:", "Posted by:", "Voucher kind:", "Reversal link:", "Products / lines"]) expect(t).toContain(label);
  });
  it("hides a field when it is unticked, and keeps the others", () => {
    const t = text(html(full, { ...detailShowAll(), remarks: false, narration: false }));
    expect(t).not.toContain("Remarks:");
    expect(t).not.toContain("Handle with care");
    expect(t).not.toContain("Narration:");
    expect(t).not.toContain("Purchase of rice");
    expect(t).toContain("Reference: REF-9");
    expect(t).toContain("Posted by: Sita Rai");
  });
  it("shows only what is ticked: remarks and posted by", () => {
    const t = text(html(full, only("remarks", "postedBy")));
    expect(t).toContain("Remarks: Handle with care");
    expect(t).toContain("Posted by: Sita Rai");
    for (const gone of ["Narration:", "Posted date:", "Status:", "Ledger:", "Reference:", "Voucher kind:", "Products / lines", "Net amount"]) expect(t).not.toContain(gone);
  });
  it("leaves out a whole section when none of its fields is ticked, and the columns follow", () => {
    const noTrail = html(full, only("remarks", "products"));
    expect(text(noTrail)).not.toContain("Posting trail");
    expect(noTrail).toContain("md:grid-cols-2");
    expect(html(full, only("remarks"))).not.toContain("md:grid-cols");
    expect(html(full)).toContain("md:grid-cols-3");
  });
  it("product details and terms/net are separate choices", () => {
    const products = text(html({}, only("products")));
    expect(products).toContain("Basmati Rice");
    expect(products).not.toContain("Net amount");
    const net = text(html({}, only("terms")));
    expect(net).toContain("Net amount 950.00");
    expect(net).not.toContain("Basmati Rice");
  });
  it("says so when nothing is ticked", () => {
    expect(text(html({}, detailShowAll(false)))).toContain("Nothing to show for this line");
  });
  it("shows the posted date the way it was stored and a dash when there is none", () => {
    expect(text(html({ postedAt: null }, only("postedAt")))).toContain("Posted date: —");
  });
});
