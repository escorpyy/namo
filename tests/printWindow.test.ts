import { describe, expect, it } from "vitest";
import { escapeHtml } from "../src/lib/printWindow";

describe("print window text", () => {
  it("shows markup in a name as text", () => {
    expect(escapeHtml(`<img src=x onerror="a('b')">&`)).toBe("&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;");
  });
});
