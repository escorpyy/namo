import { describe, expect, it } from "vitest";
import { MASTERS } from "../shared/masters";
import { copyMasterForm } from "../src/lib/form";
import type { Row } from "../src/lib/form";

describe("copyMasterForm", () => {
  it("starts a new record with a fresh code and a collision-safe copied description", () => {
    const def = MASTERS["account-groups"];
    const source: Row = { id: 1, code: "ASSET", description: "Current Assets", type: "ASSET", isActive: true };
    const items: Row[] = [source, { id: 2, code: "ASSET2", description: "Current Assets (Copy)", type: "ASSET", isActive: true }];

    const copy = copyMasterForm(def, source, items);

    expect(copy.code).toBe("");
    expect(copy.description).toBe("Current Assets (Copy 2)");
    expect(copy.type).toBe("ASSET");
    expect(copy.isActive).toBe(true);
  });

  it("copies setup fields but leaves user identity fields empty", () => {
    const def = MASTERS.users;
    const source: Row = { id: 7, name: "Asha Accountant", email: "asha@example.test", calendarPreference: "BS", isActive: true };

    const copy = copyMasterForm(def, source, [source]);

    expect(copy.name).toBe("Asha Accountant (Copy)");
    expect(copy.email).toBe("");
    expect(copy.calendarPreference).toBe("BS");
    expect(copy.isActive).toBe(true);
  });

  it("starts a copied Round Off term inactive because only one may be active", () => {
    const def = MASTERS["purchase-terms"];
    const source: Row = {
      id: 3, code: "ROUND", name: "Round Off", category: "ROUNDED", vatTreatment: "NONE", roundingMethod: "NEAREST",
      nature: "ADDITIVE", isProductwise: false, isMandatory: true, isEditable: false, sequence: 900,
      defaultCalcType: "AMOUNT", defaultValue: "0", calcBase: "RUNNING_TOTAL", baseTermId: null,
      distributeToLines: false, allocationBasis: null, generalLedgerId: 1, affectsStockValue: false,
      defaultAgainstLedgerId: null, isActive: true,
    };

    const copy = copyMasterForm(def, source, [source]);

    expect(copy.code).toBe("");
    expect(copy.name).toBe("Round Off (Copy)");
    expect(copy.isActive).toBe(false);
    expect(copy.sequence).toBe("900");
  });
});
