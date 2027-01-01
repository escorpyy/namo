import { describe, expect, it } from "vitest";
import { coversAllBranches } from "../src/shell/allBranches";

describe("All branches in the header", () => {
  it("is taken by reports and masters, never by entry screens", () => {
    for (const s of ["rpt-vat", "rpt-purchase", "fs-trial-balance", "nfrs-sme-cash-flow"]) expect(coversAllBranches(s), s).toBe(true);
    for (const s of ["journal-voucher", "purchase-bills", "cheque-issued", "rpt-bank"]) expect(coversAllBranches(s), s).toBe(false);
  });
});
