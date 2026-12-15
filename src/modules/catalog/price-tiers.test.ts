import { describe, expect, it } from "vitest";
import {
  normalizePriceTiers,
  priceForQuantity,
  validatePriceTiers,
} from "./price-tiers";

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

describe("validatePriceTiers", () => {
  it("accepts non-overlapping ascending tiers", () => {
    expect(validatePriceTiers(tiers)).toEqual([]);
  });

  it("rejects overlapping tiers", () => {
    const errors = validatePriceTiers([
      { minQuantity: 1, maxQuantity: 15, unitPriceCents: 1000 },
      { minQuantity: 10, maxQuantity: null, unitPriceCents: 900 },
    ]);
    expect(errors.length).toBeGreaterThan(0);
  });

  it("rejects open-ended tier followed by another tier", () => {
    const errors = validatePriceTiers([
      { minQuantity: 1, maxQuantity: null, unitPriceCents: 1000 },
      { minQuantity: 10, maxQuantity: 20, unitPriceCents: 900 },
    ]);
    expect(errors.length).toBeGreaterThan(0);
  });
});

describe("normalizePriceTiers", () => {
  it("computes normalized unit price per base unit for every tier", () => {
    const normalized = normalizePriceTiers(
      [
        { minQuantity: 10, maxQuantity: null, unitPriceCents: 4500 },
        { minQuantity: 1, maxQuantity: 9, unitPriceCents: 5000 },
      ],
      100,
    );
    expect(normalized).toEqual([
      {
        minQuantity: 1,
        maxQuantity: 9,
        unitPriceCents: 5000,
        normalizedUnitPriceCents: 50,
      },
      {
        minQuantity: 10,
        maxQuantity: null,
        unitPriceCents: 4500,
        normalizedUnitPriceCents: 45,
      },
    ]);
  });
});
