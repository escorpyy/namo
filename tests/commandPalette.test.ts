import { describe, expect, it } from "vitest";
import { score } from "../src/components/CommandPalette";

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
});
