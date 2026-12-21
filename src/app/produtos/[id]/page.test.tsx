// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { currentViewer, type Viewer } from "@/modules/auth-orgs/viewer";
import { resolveOfferAvailability } from "@/modules/catalog/availability";
import { searchCatalog } from "@/modules/catalog";
import ProductPage from "./page";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => ({ getDb: vi.fn() }));
vi.mock("@/modules/catalog/media", () => ({
  listProductMediaForViewer: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/modules/catalog", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/catalog")>();
  return {
    ...actual,
    searchCatalog: vi.fn(),
  };
});
vi.mock("@/modules/auth-orgs/viewer", () => ({ currentViewer: vi.fn() }));

afterEach(cleanup);

const PRODUCT_ID = "11111111-1111-4111-8111-111111111111";

function mockProductResult() {
  vi.mocked(searchCatalog).mockResolvedValue({
    items: [
      {
        id: PRODUCT_ID,
        name: "Papel A4",
        brand: "Office",
        description: "Resma 500 folhas",
        ncm: null,
        gtinEan: "7899990005678",
        baseUnit: "UN",
        attributes: {},
        attributeSchemaIssues: [],
        hasIncompatibleAttributes: false,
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
            supplierState: "SP",
            supplierCity: "São Paulo",
            sku: "A4-500",
            priceMode: "PUBLIC_PRICE",
            packUnit: "RESMA",
            packQuantity: 500,
            packLabel: "1 resma",
            minOrderQuantity: 1,
            availability: resolveOfferAvailability({
              status: "AVAILABLE",
              quantity: 25,
              updatedAt: new Date(),
              source: "MANUAL",
            }),
            tiers: [],
            referencePriceCents: 2500,
            normalizedUnitPriceCents: 5,
          },
        ],
      },
    ],
    total: 1,
    limit: 1,
    offset: 0,
    appliedLocation: { state: "SP", city: "São Paulo", cep: "01001000" },
    facets: { categories: [], segments: [], activeCategorySchema: {} },
  });
}

it("preserves search filters, term, attributes, price and pagination on the back-to-search link", async () => {
  mockProductResult();
  vi.mocked(currentViewer).mockResolvedValue(null);

  render(
    await ProductPage({
      params: Promise.resolve({ id: PRODUCT_ID }),
      searchParams: Promise.resolve({
        q: "papel",
        segmento: "escritorio-limpeza",
        categoria: "papelaria",
        uf: "sp",
        cidade: "São Paulo",
        cep: "01001-000",
        restricao: "unrestricted",
        precoMin: "20",
        precoMax: "40",
        incluirSobCotacao: "1",
        pagina: "2",
        "attr.gramatura": "75",
      }),
    }),
  );

  const backLink = screen.getByRole("link", { name: "Voltar à busca" });
  expect(backLink).toHaveAttribute(
    "href",
    "/buscar?q=papel&segmento=escritorio-limpeza&categoria=papelaria&uf=SP&cidade=S%C3%A3o+Paulo&cep=01001-000&restricao=unrestricted&precoMin=20&precoMax=40&incluirSobCotacao=1&pagina=2&attr.gramatura=75",
  );
});

it("shows login and register CTAs with return URL to the product for guests", async () => {
  mockProductResult();
  vi.mocked(currentViewer).mockResolvedValue(null);

  render(
    await ProductPage({
      params: Promise.resolve({ id: PRODUCT_ID }),
      searchParams: Promise.resolve({ uf: "SP", q: "papel" }),
    }),
  );

  const expectedNext = encodeURIComponent(
    `/produtos/${PRODUCT_ID}?q=papel&uf=SP`,
  );
  expect(
    screen.getByRole("link", { name: "Entrar para cotar" }),
  ).toHaveAttribute("href", `/login?next=${expectedNext}`);
  expect(
    screen.getByRole("link", { name: "Cadastrar empresa" }),
  ).toHaveAttribute("href", `/cadastro?next=${expectedNext}`);
  expect(
    screen.queryByRole("link", { name: /Solicitar cotação/i }),
  ).not.toBeInTheDocument();
});

it("shows quote actions and hides guest CTA for a logged-in buyer", async () => {
  mockProductResult();
  vi.mocked(currentViewer).mockResolvedValue({
    userId: "buyer-user",
    userName: "Carla",
    email: "carla@example.com",
    isPlatformAdmin: false,
    organizationId: "buyer-org",
    organizationName: "Pet Bem Estar",
    organizationStatus: "ACTIVE",
    isBuyer: true,
    isSupplier: false,
    role: "BUYER_AGENT",
  } satisfies Viewer);

  render(
    await ProductPage({
      params: Promise.resolve({ id: PRODUCT_ID }),
      searchParams: Promise.resolve({ uf: "SP" }),
    }),
  );

  expect(
    screen.queryByRole("link", { name: "Entrar para cotar" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "Solicitar cotação com Papelaria" }),
  ).toBeInTheDocument();
});
