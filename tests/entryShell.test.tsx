import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { HField, HeaderSummary, WideHeader, CountStrip } from "../src/components/purchase/EntryShell";

describe("entry shell pieces", () => {
  it("renders header fields with the flow marker and a required star", () => {
    const html = renderToStaticMarkup(<WideHeader><HField label="Customer" span={4} required error="Pick the customer."><input className="fld" /></HField></WideHeader>);
    expect(html).toContain("data-bill-header-field");
    expect(html).toContain("grid-column:span 4 / span 4");
    expect(html).toContain("Pick the customer.");
    expect(html).toContain("*");
  });
  it("renders the folded summary with the unfold shortcut", () => {
    const html = renderToStaticMarkup(<HeaderSummary onOpen={() => {}} items={["Acme", "Inv 1", "2083-01-01"]} />);
    expect(html).toContain("Acme");
    expect(html).toContain("Alt+Shift+H");
  });
  it("renders count strips", () => {
    expect(renderToStaticMarkup(<CountStrip items={[["Lines", 3]]} />)).toContain("Lines");
  });
});
