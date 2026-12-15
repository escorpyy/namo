import { describe, expect, it } from "vitest";
import { groupIN } from "../src/components/purchase/Bits";

describe("numeric display formatting", () => {
  it("shows exactly two decimals with Indian grouping", () => {
    expect(groupIN("1234567")).toBe("12,34,567.00");
    expect(groupIN("1234.5")).toBe("1,234.50");
    expect(groupIN("-12.345")).toBe("-12.35");
  });

  it("leaves non-numeric labels unchanged", () => {
    expect(groupIN("—")).toBe("—");
  });
});
