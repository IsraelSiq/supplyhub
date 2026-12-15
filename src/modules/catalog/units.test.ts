import { describe, expect, it } from "vitest";
import { formatPackLabel, normalizeUnitPriceCents } from "./units";

describe("normalizeUnitPriceCents", () => {
  it("divides the pack price by the base units in the pack", () => {
    expect(normalizeUnitPriceCents(5000, 100)).toBe(50);
  });

  it("keeps sub-cent precision", () => {
    expect(normalizeUnitPriceCents(1990, 5000)).toBe(0.398);
  });

  it("makes different pack sizes comparable", () => {
    const box100 = normalizeUnitPriceCents(4990, 100);
    const box50 = normalizeUnitPriceCents(2600, 50);
    expect(box100).toBeLessThan(box50);
  });

  it("rejects invalid pack quantities and prices", () => {
    expect(() => normalizeUnitPriceCents(100, 0)).toThrow(RangeError);
    expect(() => normalizeUnitPriceCents(-1, 1)).toThrow(RangeError);
  });
});

describe("formatPackLabel", () => {
  it("formats packs like 'cx c/ 100 un'", () => {
    expect(formatPackLabel("CX", 100, "UN")).toBe("cx c/ 100 un");
    expect(formatPackLabel("UN", 1, "UN")).toBe("un");
  });
});
