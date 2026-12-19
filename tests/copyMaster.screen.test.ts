import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import CopyMasterScreen from "../src/screens/CopyMasterScreen";

const company = (id: number, code: string, name: string) => ({ id, code, name, branches: [], fiscalYears: [] });
const props = (companies: ReturnType<typeof company>[]) => ({ companies, companyId: companies[0].id, userId: 1, setStatus: () => {}, dirtyRef: { current: false } });

describe("Copy Master screen", () => {
  it("offers a source, a target and a preview before anything can be copied", () => {
    const html = renderToStaticMarkup(createElement(CopyMasterScreen, props([company(1, "ABC", "ABC Traders"), company(2, "XYZ", "XYZ Retail")])));
    expect(html).toContain("Copy from");
    expect(html).toContain("Copy into");
    expect(html).toContain("ABC — ABC Traders");
    expect(html).toContain("XYZ — XYZ Retail");
    expect(html).toContain("Nothing is written until you press Copy.");
    // Preview and Copy are both disabled until masters are chosen
    expect(html.match(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*(Preview|Copy)/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("asks for a second company when there is only one", () => {
    const html = renderToStaticMarkup(createElement(CopyMasterScreen, props([company(1, "ABC", "ABC Traders")])));
    expect(html).toContain("needs at least two companies");
    expect(html).not.toContain("Copy from");
  });
});
