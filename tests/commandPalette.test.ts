import { describe, expect, it } from "vitest";
import { extensionQuery, matchesMasterRecord, score } from "../src/components/CommandPalette";

describe("command palette matching", () => {
  it("prioritizes an exact alias over every label match", () => {
    expect(score("Purchase Invoice", "pi", "pi")).toBe(-1);
  });

  it("matches an alias prefix and keeps ordinary label matches available", () => {
    expect(score("Purchase Invoice", "p", "pi")).toBe(0.5);
    expect(score("Purchase Invoice", "invoice")).toBe(0);
  });

  it("matches every query word and supports initials-style fuzzy matching", () => {
    expect(score("Purchase Invoice", "purchase invoice")).toBe(0);
    expect(score("Purchase Invoice", "pinv")).toBe(10);
    expect(score("Purchase Invoice", "sales")).toBeNull();
  });

  it("trims and compares aliases case-insensitively", () => {
    expect(score("Cash / Bank", " CB ", "cb")).toBe(-1);
  });

  it("parses a master alias extension such as agm>rara", () => {
    const items = [{ id: "account-groups", label: "Account Group Master", section: "Master", alias: "agm" }];
    expect(extensionQuery("agm>rara", items)).toEqual({ item: items[0], text: "rara" });
    expect(extensionQuery("agm>   ", items)).toBeNull();
    expect(extensionQuery("agm-rara", items)).toBeNull();
    expect(extensionQuery("purchase invoice", items)).toBeNull();
  });

  it("matches record names and codes so multiple records can be selected", () => {
    expect(matchesMasterRecord({ id: 1, code: "RARA-01", description: "Rara Assets" }, "rara")).toBe(true);
    expect(matchesMasterRecord({ id: 2, code: "CASH", description: "Cash" }, "rara")).toBe(false);
    expect(matchesMasterRecord({ id: 3, code: "CASH", description: "Cash" }, "   ")).toBe(false);
  });
});
