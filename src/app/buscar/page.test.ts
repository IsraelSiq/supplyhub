// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { currentViewer, type Viewer } from "@/modules/auth-orgs/viewer";
import { searchCatalog } from "@/modules/catalog";
import BuscarPage from "./page";

vi.mock("@/db", () => ({ getDb: vi.fn() }));
vi.mock("@/modules/catalog", () => ({
  BRAZILIAN_STATES: [],
  buildCategoryTree: () => [],
  searchCatalog: vi.fn(),
}));
vi.mock("@/modules/auth-orgs/viewer", () => ({ currentViewer: vi.fn() }));

afterEach(cleanup);

it("forwards the city to catalog search only when specified", async () => {
  await BuscarPage({
    searchParams: Promise.resolve({ uf: "sp", cidade: " São Paulo " }),
  });
  expect(searchCatalog).toHaveBeenLastCalledWith(
    undefined,
    expect.objectContaining({ state: "SP", city: "São Paulo" }),
  );

  await BuscarPage({ searchParams: Promise.resolve({ uf: "sp" }) });
  expect(searchCatalog).toHaveBeenLastCalledWith(
    undefined,
    expect.objectContaining({ state: "SP", city: undefined }),
  );
});

it.each([
  ["buyer", { isBuyer: true, role: "BUYER_AGENT" }, true],
  ["read-only buyer", { isBuyer: true, role: "VIEWER" }, false],
  ["supplier", { isBuyer: false, role: "OWNER" }, false],
  ["guest", null, false],
] as const)(
  "links cards to their detail and gates quote actions for the %s",
  async (_actor, viewer, canQuote) => {
    vi.mocked(currentViewer).mockResolvedValue(viewer as Viewer | null);
    vi.mocked(searchCatalog).mockResolvedValue({
      items: [
        {
          id: "demo-product",
          name: "Papel A4",
          brand: null,
          description: null,
          ncm: null,
          gtinEan: null,
          baseUnit: "UN",
          attributes: {},
          aliases: [],
          categoryId: "paper",
          categorySlug: "papel",
          categoryName: "Papel",
          segmentId: "office",
          segmentSlug: "escritorio",
          segmentName: "Escritório",
          relevanceScore: 0,
          restriction: { restricted: false, requiredDocs: [] },
          eligibleSupplierCount: 1,
          eligibleOffers: [
            {
              offerId: "demo-offer",
              supplierOrganizationId: "demo-supplier",
              supplierName: "Papelaria",
              supplierState: null,
              supplierCity: null,
              sku: null,
              priceMode: "ON_QUOTE",
              packUnit: "UN",
              packQuantity: 1,
              packLabel: "1 un",
              minOrderQuantity: 1,
              tiers: [],
              referencePriceCents: null,
              normalizedUnitPriceCents: null,
            },
          ],
        },
      ],
      total: 1,
      limit: 50,
      offset: 0,
      appliedLocation: { state: "SP", city: "São Paulo", cep: "01001000" },
      facets: { categories: [], segments: [], activeCategorySchema: {} },
    });
    render(
      await BuscarPage({
        searchParams: Promise.resolve({
          uf: "sp",
          cidade: "São Paulo",
          cep: "01001-000",
        }),
      }),
    );
    expect(screen.getByRole("link", { name: "Papel A4" })).toHaveAttribute(
      "href",
      "/produtos/demo-product?uf=SP&cidade=S%C3%A3o+Paulo&cep=01001-000",
    );
    const quote = screen.queryByRole("link", {
      name: "Solicitar cotação com Papelaria",
    });
    if (canQuote)
      expect(quote).toHaveAttribute(
        "href",
        "/cotacoes/nova?produto=demo-product&fornecedor=demo-supplier&cep=01001000&uf=SP&cidade=S%C3%A3o+Paulo",
      );
    else expect(quote).not.toBeInTheDocument();
  },
);

it("warns the buyer when explicit UF conflicts with the entered CEP", async () => {
  vi.mocked(searchCatalog).mockResolvedValue({
    items: [],
    total: 0,
    limit: 50,
    offset: 0,
    appliedLocation: {
      state: "RS",
      city: null,
      cep: "90450000",
      conflictingState: "SP",
    },
    facets: { categories: [], segments: [], activeCategorySchema: {} },
  });
  render(
    await BuscarPage({
      searchParams: Promise.resolve({ uf: "SP", cep: "90450-000" }),
    }),
  );
  expect(screen.getByRole("status")).toHaveTextContent(
    "O CEP 90450000 pertence à UF RS (não SP).",
  );
});
