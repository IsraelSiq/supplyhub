// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  computePriceHistorySummary,
  type PriceHistoryEntry,
} from "@/modules/price-history/types";
import { ProductPriceHistoryPanel } from "./product-price-history-panel";

describe("ProductPriceHistoryPanel", () => {
  it("prompts anonymous visitors to sign in", () => {
    render(
      <ProductPriceHistoryPanel
        authenticated={false}
        loginHref="/login?next=%2Fprodutos%2F1"
        baseUnit="UN"
        summary={null}
        entries={[]}
      />,
    );

    expect(screen.getByText("Histórico de preços")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Entrar para ver histórico" }),
    ).toHaveAttribute("href", "/login?next=%2Fprodutos%2F1");
  });

  it("renders distinct badges for public, own quote, purchased and expired entries with unavailable components", () => {
    const entries: PriceHistoryEntry[] = [
      {
        id: "1",
        productId: "p1",
        source: "PURCHASED_ORDER",
        sourceLabel: "Preço comprado",
        visibility: "TENANT_PRIVATE",
        status: "ACTIVE",
        isExpired: false,
        currency: "BRL",
        unitPriceCents: 4800,
        normalizedUnitPriceCents: 48,
        baseUnit: "UN",
        packUnit: "CX",
        packQuantity: 100,
        packLabel: "cx c/ 100 un",
        quantity: 10,
        freightType: "CIF",
        freightCents: 0,
        taxesIncluded: null,
        unavailableComponents: ["taxes"],
        unavailableComponentLabels: ["Impostos não informados"],
        observedAt: "2026-12-20T12:00:00.000Z",
        validUntil: null,
        supplierOrganizationId: "s1",
        supplierName: "MedSupply",
        offerId: null,
        quoteId: "q1",
        purchaseOrderId: "po1",
      },
      {
        id: "2",
        productId: "p1",
        source: "OWN_QUOTE",
        sourceLabel: "Cotação própria",
        visibility: "TENANT_PRIVATE",
        status: "EXPIRED",
        isExpired: true,
        currency: "BRL",
        unitPriceCents: 5100,
        normalizedUnitPriceCents: 51,
        baseUnit: "UN",
        packUnit: "CX",
        packQuantity: 100,
        packLabel: "cx c/ 100 un",
        quantity: 5,
        freightType: "FOB",
        freightCents: null,
        taxesIncluded: null,
        unavailableComponents: ["taxes", "freight"],
        unavailableComponentLabels: [
          "Impostos não informados",
          "Frete não incluso / a combinar",
        ],
        observedAt: "2026-12-10T12:00:00.000Z",
        validUntil: "2026-12-12T23:59:59.000Z",
        supplierOrganizationId: "s1",
        supplierName: "MedSupply",
        offerId: null,
        quoteId: "q2",
        purchaseOrderId: null,
      },
      {
        id: "3",
        productId: "p1",
        source: "PUBLIC_OFFER",
        sourceLabel: "Preço público",
        visibility: "PUBLIC",
        status: "ACTIVE",
        isExpired: false,
        currency: "BRL",
        unitPriceCents: 5500,
        normalizedUnitPriceCents: 55,
        baseUnit: "UN",
        packUnit: "CX",
        packQuantity: 100,
        packLabel: "cx c/ 100 un",
        quantity: 1,
        freightType: null,
        freightCents: null,
        taxesIncluded: null,
        unavailableComponents: ["taxes", "freight"],
        unavailableComponentLabels: [
          "Impostos não informados",
          "Frete não incluso / a combinar",
        ],
        observedAt: "2026-12-01T12:00:00.000Z",
        validUntil: "2027-01-01T12:00:00.000Z",
        supplierOrganizationId: "s1",
        supplierName: "MedSupply",
        offerId: "o1",
        quoteId: null,
        purchaseOrderId: null,
      },
    ];

    render(
      <ProductPriceHistoryPanel
        authenticated={true}
        loginHref="/login"
        baseUnit="UN"
        summary={computePriceHistorySummary("UN", entries)}
        entries={entries}
      />,
    );

    expect(screen.getByText("Preço comprado")).toBeInTheDocument();
    expect(screen.getByText("Cotação própria")).toBeInTheDocument();
    expect(screen.getByText("Preço público")).toBeInTheDocument();
    expect(screen.getByText("Expirado")).toBeInTheDocument();
    expect(screen.getByText(/Impostos não informados/)).toBeInTheDocument();
    expect(screen.getByText(/Qtd\.: 10/)).toBeInTheDocument();
    expect(screen.getByText("CIF incluso")).toBeInTheDocument();
    expect(screen.getByText("FOB (a combinar)")).toBeInTheDocument();
  });
});
