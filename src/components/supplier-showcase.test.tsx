// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { SupplierShowcase } from "@/modules/suppliers/public-profile";
import { SupplierShowcaseView } from "./supplier-showcase";

function supplier(overrides: Partial<SupplierShowcase> = {}): SupplierShowcase {
  return {
    organizationId: "org",
    slug: "fornecedor",
    name: "Fornecedor",
    headline: null,
    description: null,
    website: null,
    contactEmail: null,
    contactPhone: null,
    contactWhatsapp: null,
    coverage: [],
    categories: [],
    offers: [],
    published: true,
    indexingAllowed: false,
    reviewStatus: "APPROVED",
    reviewNote: null,
    ...overrides,
  };
}

describe("SupplierShowcaseView", () => {
  it("shows volume tiers instead of treating tier-only public prices as on-quote", () => {
    render(
      <SupplierShowcaseView
        supplier={supplier({
          offers: [
            {
              id: "offer",
              productId: "product",
              productName: "Soro fisiológico",
              productBrand: null,
              categoryName: "Insumos",
              packLabel: "1 UN",
              minOrderQuantity: 1,
              priceMode: "PUBLIC_PRICE",
              referencePriceCents: null,
              tiers: [
                {
                  minQuantity: 1,
                  maxQuantity: null,
                  unitPriceCents: 1299,
                  normalizedUnitPriceCents: 1299,
                },
              ],
            },
          ],
        })}
      />,
    );

    expect(screen.getByText(/1\+ embalagens:/)).toBeInTheDocument();
    expect(screen.queryByText("Preço sob cotação")).not.toBeInTheDocument();
  });

  it("prefixes Brazilian national WhatsApp numbers even when the area code is 55", () => {
    render(
      <SupplierShowcaseView
        supplier={supplier({ contactWhatsapp: "(55) 99999-0000" })}
      />,
    );

    expect(screen.getByRole("link", { name: /WhatsApp/ })).toHaveAttribute(
      "href",
      "https://wa.me/5555999990000",
    );
  });
});
