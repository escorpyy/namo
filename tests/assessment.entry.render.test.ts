import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import ImportCostAssessmentEntry, { blankForm } from "../src/screens/purchase/ImportCostAssessmentScreen";
import type { PLookups } from "../src/api";

// The cost assessment entry now sits on the shared entry shell (the purchase bill layout): the wide header, the charge tabs as the lines,
// remarks underneath, the Vendor / Stock / Ledger panel and the tape footer. A static render of a new assessment checks the pieces are all there.

const lookups = {
  vendors: [{ id: 7, code: "V001", name: "Himal Traders", isActive: true, requiresSubLedger: false, paymentTermDays: 30, creditLimit: "50000.00" }],
  subLedgers: [], agents: [], locations: [], units: [], products: [], terms: [],
  fiscalYears: [{ id: 1, code: "2082/83", startDate: "2025-07-17", endDate: "2026-07-16", isActive: true, isClosed: false, isCurrent: true }],
} as unknown as PLookups;

const props = {
  companyId: 1, branchId: 1, userId: 1, branchName: "Head office", fyCode: "2082/83", calendar: "AD" as const,
  setStatus: () => {}, dirtyRef: { current: false }, externalMessage: null,
  tabId: 1, lookups, imports: [], assessments: [], docId: null, snapRef: { current: null },
  onMeta: () => {}, onNew: () => {}, onClose: () => {}, onChanged: () => {},
};

describe("cost assessment entry on the shared shell", () => {
  const html = renderToStaticMarkup(createElement(ImportCostAssessmentEntry, { ...props, initialForm: blankForm(lookups, "2082/83") }));

  it("shows the wide header with the goods bill as the party field", () => {
    expect(html).toContain("data-bill-header");
    expect(html).toContain("Assessment No");
    expect(html).toContain("Assessment Date");
    expect(html).toContain("Posted goods bill (local or import)");
    expect(html).toContain('data-field="importBillId"');
  });

  it("keeps the charge tabs and the charges grid as the lines, with remarks underneath", () => {
    for (const tab of ["Charge terms", "Product-wise", "Full matrix", "Ledger check"]) expect(html).toContain(tab);
    expect(html).toContain('data-grid="charges"');
    expect(html).toContain('data-field="remarks"');
  });

  it("has the Vendor / Stock / Ledger panel and the footer buttons", () => {
    expect(html).toContain("Vendor context");
    expect(html).toContain("Choose a goods bill to see its vendor.");
    expect(html).toContain("Stock");
    expect(html).toContain("Ledger");
    expect(html).toContain("data-save-button");
    expect(html).toContain("Save draft");
    expect(html).toContain("Alt+Shift+S"); // the panel toggle shortcut shared with the purchase bill
  });

  it("no longer has the old two-step header / charges flow", () => {
    expect(html).not.toContain("Continue to charges");
    expect(html).not.toContain("Landed cost</h"); // the old side panel title
  });
});
