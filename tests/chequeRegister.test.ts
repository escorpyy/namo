import { describe, expect, it } from "vitest";
import type { ChequeRow } from "../src/api";
import { chequeColumns, chequeDimensions, filterCheques, layoutCheques, stackColumns, sumOf } from "../src/lib/chequeRegister";

const row = (over: Partial<ChequeRow>): ChequeRow => ({
  id: 1, partyId: 1, party: "Ram", bankLedgerId: null, bank: null, drawerBank: "NABIL", chequeNumber: "1", chequeDate: "2026-12-01", amount: "100.10",
  status: "PENDING", statusDate: "2026-12-01", remarks: "", refNo: "", issuerName: "", issuerType: "", agentId: null, agent: null, instrument: "CHEQUE",
  fee: "0", voucherNo: null, paid: "0.00", reserved: "", voucherId: null, followUp: "", nextFollowUpDate: null, phone: "", ...over,
});
const rows = [row({}), row({ id: 2, party: "Sita", amount: "200.20" }), row({ id: 3, status: "CLEARED", chequeDate: "2026-11-01", voucherNo: "R-7" })];
const dimensions = chequeDimensions("RECEIVED", "AD", "2026-12-27");

describe("cheque register", () => {
  it("has one voucher column and no AD columns", () => {
    const labels = chequeColumns("RECEIVED", "BS", "2026-12-27").map((c) => c.label);
    expect(labels).toContain("Voucher no.");
    expect(labels).not.toContain("Voucher");
    expect(labels.filter((l) => l.includes("(AD)"))).toEqual([]);
  });
  it("filters by period and ticked values", () => {
    const ids = (o: { from?: string; status?: string[] }) => filterCheques(rows, { from: o.from ?? "", to: "", search: "", filters: { status: o.status ?? [] }, dimensions }).map((r) => r.id);
    expect(ids({})).toEqual([1, 2, 3]);
    expect(ids({ from: "2026-12-01" })).toEqual([1, 2]);
    expect(ids({ status: ["Cleared"] })).toEqual([3]);
  });
  it("groups with subtotals, or totals only", () => {
    const levels = [dimensions.find((d) => d.id === "party")!];
    expect(layoutCheques(rows, { levels, totalsOnly: false, below: true }).map((e) => e.kind)).toEqual(["group", "row", "row", "subtotal", "group", "row", "subtotal"]);
    expect(layoutCheques(rows, { levels, totalsOnly: true, below: false }).map((e) => e.kind)).toEqual(["group", "group"]);
  });
  it("adds money exactly", () => {
    const amount = chequeColumns("RECEIVED", "AD", "2026-12-27").find((c) => c.id === "amount")!;
    expect(sumOf(rows.slice(0, 2), amount)).toBe("300.30");
  });
  it("stacks a column under the one before it", () => {
    const list = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(stackColumns(list, ["a", "b"]).map((cell) => cell.map((c) => c.id))).toEqual([["a", "b"], ["c"]]);
  });
});
