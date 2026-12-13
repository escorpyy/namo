import { describe, expect, it } from "vitest";
import { featureOf, resolveEntry } from "../shared/entryControl";

describe("transaction line column Entry Control", () => {
  it("keeps Rate visible and editable by default while direct Basic Amount entry starts disabled", () => {
    const rate = featureOf("PURCHASE_BILL", "lineRate");
    const amount = featureOf("PURCHASE_BILL", "lineBasicAmount");
    expect(rate).toBeDefined();
    expect(amount).toBeDefined();
    expect(resolveEntry(rate!)).toMatchObject({ show: true, edit: true });
    expect(resolveEntry(amount!)).toMatchObject({ show: true, edit: false });
  });

  it("resolves per-company variance rule and both thresholds over the standard defaults", () => {
    const feature = featureOf("SALES_INVOICE", "lineAmountVariance");
    expect(feature?.thresholds).toBe(true);
    expect(resolveEntry(feature!)).toMatchObject({ rule: "WARN", thresholdPercent: "25.00", thresholdAmount: "1000.00" });
    expect(resolveEntry(feature!, { rule: "BLOCK", thresholdPercent: "12.5", thresholdAmount: "500" }))
      .toMatchObject({ rule: "BLOCK", thresholdPercent: "12.5", thresholdAmount: "500" });
  });
});
