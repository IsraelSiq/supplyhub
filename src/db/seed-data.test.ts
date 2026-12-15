import { describe, expect, it } from "vitest";
import { BASE_UNITS } from "@/modules/catalog/units";
import { registrationInput } from "@/modules/auth-orgs/validation";
import { allSeedProducts, seedOrganizations, seedSegments } from "./seed-data";

describe("seed data", () => {
  it("has one regulated and one common segment", () => {
    expect(seedSegments).toHaveLength(2);
    expect(seedSegments.filter((s) => s.isRegulated)).toHaveLength(1);
    expect(seedSegments.filter((s) => !s.isRegulated)).toHaveLength(1);
  });

  it("models venda restrita only in the regulated segment", () => {
    for (const segment of seedSegments) {
      const hasRestricted = segment.categories.some(
        (c) =>
          c.restrictionLevel === "RESTRICTED" ||
          c.products.some((p) => p.restricted),
      );
      expect(hasRestricted).toBe(segment.isRegulated);
    }
  });

  it("requires documents for every restricted category", () => {
    for (const { category } of allSeedProducts()) {
      if (category.restrictionLevel === "RESTRICTED") {
        expect(category.requiredBuyerDocTypes.length).toBeGreaterThan(0);
      }
    }
  });

  it("uses unique product keys and valid base units", () => {
    const products = allSeedProducts().map(({ product }) => product);
    expect(new Set(products.map((p) => p.key)).size).toBe(products.length);
    for (const product of products)
      expect(BASE_UNITS).toContain(product.baseUnit);
  });

  it("only offers products that exist, from supplier organizations", () => {
    const keys = new Set(allSeedProducts().map(({ product }) => product.key));
    for (const org of seedOrganizations) {
      if (org.offers?.length) expect(org.isSupplier).toBe(true);
      for (const offer of org.offers ?? [])
        expect(keys).toContain(offer.productKey);
    }
  });

  it("uses valid 14-digit CNPJs", () => {
    for (const org of seedOrganizations) {
      expect(org.cnpj).toMatch(/^\d{14}$/);
      expect(registrationInput.shape.cnpj.safeParse(org.cnpj).success).toBe(
        true,
      );
    }
  });
});
