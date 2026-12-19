import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WorkspaceTabs } from "../src/components/purchase/WorkspaceTabs";

const render = (active: "list" | number) => renderToStaticMarkup(createElement(WorkspaceTabs, {
  ariaLabel: "Purchase bill tabs", active,
  tabs: [{ id: 4, title: "PB-004", dirty: true }, { id: 5, title: "New bill", dirty: false }],
  onSelect: () => {}, onClose: () => {}, onNew: () => {}, newTitle: "New bill (F3)",
  navigation: { ids: [4, 3], currentId: active === 4 ? 4 : null, onNavigate: () => {} },
}));

describe("purchase workspace tabs accessibility", () => {
  it("links each tab to its panel and keeps non-tab controls outside the tablist", () => {
    const html = render(4);
    expect(html).toContain('role="tablist" aria-label="Purchase bill tabs"');
    expect(html).toContain('id="purchase-workspace-tab-4"');
    expect(html).toContain('aria-controls="purchase-workspace-panel-4"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('aria-label="Close PB-004 tab (Alt+W)"');
    expect(html.indexOf('aria-label="Close PB-004 tab')).toBeGreaterThan(html.indexOf('</div>'));
  });

  it("provides one keyboard entry point when the register is active", () => {
    const html = render("list");
    expect(html).toContain('id="purchase-workspace-tab-4"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('aria-selected="false"');
  });
});
