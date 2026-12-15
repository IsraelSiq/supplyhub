import { describe, expect, it } from "vitest";
import { priceForQuantity } from "./price-tiers";

const tiers = [
  { minQuantity: 1, maxQuantity: 9, unitPriceCents: 1000 },
  { minQuantity: 10, maxQuantity: 49, unitPriceCents: 900 },
  { minQuantity: 50, maxQuantity: null, unitPriceCents: 800 },
];

describe("priceForQuantity", () => {
  it.each([
    [1, 1000],
    [9, 1000],
    [10, 900],
    [49, 900],
    [50, 800],
    [500, 800],
  ])("quantity %i costs %i cents per unit", (quantity, expected) => {
    expect(priceForQuantity(tiers, quantity)).toBe(expected);
  });

  it("returns null when no tier matches", () => {
    expect(priceForQuantity(tiers.slice(1), 5)).toBeNull();
  });
});
