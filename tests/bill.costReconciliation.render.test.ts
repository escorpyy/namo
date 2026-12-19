import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BillCostReconciliation } from "../src/components/purchase/BillCostReconciliation";
import type { PDoc } from "../src/api";

const doc = {
  id: 8, companyId: 1, branchId: 2, fiscalYear: "2082/83", invoiceNumber: "PB-008", purchaseType: "GOODS_PURCHASE_OTHERS",
  importCostSources: [{ id: 31, invoiceNumber: "SV-031", vendorName: "Cargo Co", basicAmount: "1200.00", state: "POSTED", includedInCIF: true }],
  additionalBills: [{ id: 41, invoiceNumber: "AB-041", totalAmount: "250.00", state: "POSTED" }],
  lines: [{ id: 1, lineNumber: 1, productCode: "RICE", description: "Rice", unitCode: "kg", landedRate: "145.00", landedAmount: "1450.00" }],
} as unknown as PDoc;

describe("bill linked-cost reconciliation panel", () => {
  const html = renderToStaticMarkup(createElement(BillCostReconciliation, { doc }));

  it("surfaces linked service sources and additional bill history with persisted amounts", () => {
    expect(html).toContain("Linked service invoices");
    expect(html).toContain("SV-031");
    expect(html).toContain("Cargo Co");
    expect(html).toContain("Included");
    expect(html).toContain("AB-041");
    expect(html).toContain("Additional-bill history");
    expect(html).toContain("<button");
  });

  it("shows the stored landed rate and distinguishes it from bill net cost", () => {
    expect(html).toContain("Stored landed values by line");
    expect(html).toContain("145.00 / kg");
    expect(html).toContain("Bill net cost and landed cost are separate");
  });

  it("does not render for service bills", () => {
    const service = { ...doc, purchaseType: "SERVICE_PURCHASE_FREIGHT" } as unknown as PDoc;
    expect(renderToStaticMarkup(createElement(BillCostReconciliation, { doc: service }))).toBe("");
  });
});
