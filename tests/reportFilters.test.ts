import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { purchaseApi } from "../src/api";
import { ReportFilters, emptyReportFilters, reportFilterError } from "../src/components/reports/ReportFilters";

describe("reusable report filters", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("renders configured master selectors alongside an AD/BS date range", () => {
    const html = renderToStaticMarkup(createElement(ReportFilters, {
      value: { ...emptyReportFilters("2026-01-01", "2026-12-31"), masters: { vendorGLId: "7" } },
      calendar: "BS",
      masters: [{ key: "vendorGLId", label: "Vendor", options: [{ value: 7, label: "V-7 · Vendor Seven" }] }, { key: "agentId", label: "Agent", options: [] }],
      onChange: () => {}, onApply: () => {}, onReset: () => {},
    }));
    expect(html).toContain("From (BS)");
    expect(html).toContain("To (BS)");
    expect(html).toContain("aria-label=\"Vendor\"");
    expect(html).toContain("V-7 · Vendor Seven");
    expect(html).toContain("aria-label=\"Agent\"");
    expect(html).toContain("Show report");
  });

  it("validates date order and accepts an open-ended range", () => {
    expect(reportFilterError(emptyReportFilters("2026-12-31", "2026-01-01"))).toMatch(/on or before/);
    expect(reportFilterError(emptyReportFilters("2026-01-01", ""))).toBe("");
  });

  it("sends date and master filters with a zero-based report page offset", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ total: 0, rows: [], summary: { basicAmount: "0", termAmount: "0", totalAmount: "0" } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await purchaseApi.list("bills", {
      companyId: 4, branchId: 2, fiscalYear: "", from: "2026-01-01", to: "2026-12-31", vendorGLId: 7, subLedgerId: 8,
      agentId: 9, productId: 10, locationId: 11, termId: 12, invoiceType: "IMPORT", purchaseType: "GOODS_PURCHASE_OTHERS", status: "POSTED", limit: 100, offset: 0,
    });
    const requestedUrl = String(fetchMock.mock.calls[0][0]);
    for (const value of ["from=2026-01-01", "to=2026-12-31", "vendorGLId=7", "subLedgerId=8", "agentId=9", "productId=10", "locationId=11", "termId=12", "invoiceType=IMPORT", "purchaseType=GOODS_PURCHASE_OTHERS", "status=POSTED", "offset=0"]) expect(requestedUrl).toContain(value);
  });
});
