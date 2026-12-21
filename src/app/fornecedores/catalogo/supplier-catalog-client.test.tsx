// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { resolveOfferAvailability } from "@/modules/catalog/availability";
import type { SupplierOfferRecord } from "@/modules/catalog/offers";
import { SupplierCatalogClient } from "./supplier-catalog-client";

const offer: SupplierOfferRecord = {
  id: "offer-1",
  supplierOrganizationId: "supplier-1",
  supplierName: "VetSul",
  productId: "product-1",
  productName: "Seringa",
  productBrand: null,
  productBaseUnit: "UN",
  productGtinEan: null,
  productNcm: null,
  productRestricted: false,
  segmentSlug: "saude-animal",
  categorySlug: "uso-clinico",
  categoryName: "Uso clínico",
  sku: null,
  priceMode: "ON_QUOTE",
  referencePriceCents: null,
  packUnit: "CX",
  packQuantity: 10,
  packLabel: "cx c/ 10 un",
  normalizedUnitPriceCents: null,
  minOrderQuantity: 1,
  isActive: true,
  availability: resolveOfferAvailability({
    status: "UNKNOWN",
    quantity: null,
    updatedAt: null,
    source: "MANUAL",
  }),
  tiers: [],
  createdAt: new Date(),
  updatedAt: new Date(),
};

function renderCatalog() {
  render(
    <SupplierCatalogClient
      initialSuppliers={[
        {
          id: offer.supplierOrganizationId,
          legalName: "VetSul",
          tradeName: null,
          cnpj: "11222333000181",
          city: null,
          state: null,
        },
      ]}
      initialCategories={[]}
      initialProducts={[]}
      initialOffers={[offer]}
    />,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("deactivates and reactivates an offer without deleting it", async () => {
  let active = true;
  const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") {
      active = JSON.parse(String(init.body)).isActive;
    }
    return Promise.resolve(
      Response.json({ offers: [{ ...offer, isActive: active }] }),
    );
  });
  vi.stubGlobal("fetch", fetchMock);
  renderCatalog();

  fireEvent.click(screen.getByRole("button", { name: "Desativar" }));
  expect(await screen.findByText("Inativa")).toBeVisible();
  expect(fetchMock).toHaveBeenCalledWith(
    "/api/offers/offer-1",
    expect.objectContaining({ method: "PATCH", body: '{"isActive":false}' }),
  );

  fireEvent.click(screen.getByRole("button", { name: "Reativar" }));
  await waitFor(() =>
    expect(screen.queryByText("Inativa")).not.toBeInTheDocument(),
  );
  expect(fetchMock).toHaveBeenCalledWith(
    "/api/offers/offer-1",
    expect.objectContaining({ method: "PATCH", body: '{"isActive":true}' }),
  );
});

it("only sends DELETE after the supplier confirms removal", async () => {
  const confirm = vi
    .spyOn(window, "confirm")
    .mockReturnValueOnce(false)
    .mockReturnValueOnce(true);
  const fetchMock = vi.fn().mockResolvedValue(Response.json({ offers: [] }));
  vi.stubGlobal("fetch", fetchMock);
  renderCatalog();

  fireEvent.click(screen.getByTitle("Remover oferta"));
  expect(confirm).toHaveBeenCalledWith('Remover a oferta de "Seringa"?');
  expect(fetchMock).not.toHaveBeenCalled();

  fireEvent.click(screen.getByTitle("Remover oferta"));
  expect(await screen.findByText("Nenhuma oferta ainda")).toBeVisible();
  expect(fetchMock).toHaveBeenCalledWith("/api/offers/offer-1", {
    method: "DELETE",
  });
});

it("shows the API's specific offer validation message", async () => {
  const message =
    "Ofertas PUBLIC_PRICE exigem preço de referência ou ao menos uma faixa de preço.";
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json(
        {
          error: {
            message: "Dados inválidos na requisição.",
            details: [{ path: "referencePriceCents", message }],
          },
        },
        { status: 400 },
      ),
    ),
  );
  renderCatalog();
  fireEvent.click(screen.getByRole("button", { name: "Cadastrar oferta" }));
  expect(await screen.findByText(message)).toBeVisible();
});

it("lets the supplier switch sheets when the first XLSX preview reports an empty sheet", async () => {
  const fetchMock = vi.fn((url: string, init?: RequestInit) => {
    if (url !== "/api/offers/import/xlsx/preview") {
      return Promise.resolve(Response.json({ mappings: [], jobs: [] }));
    }
    const body = init?.body as FormData;
    return Promise.resolve(
      body.get("sheetName") === "Itens"
        ? Response.json({
            preview: {
              sheetNames: ["Capa", "Itens"],
              selectedSheet: "Itens",
              headers: ["product_name"],
              appliedColumnMap: { product_name: "product_name" },
              mappingErrors: [],
              summary: { totalRows: 1, validRows: 1 },
              rows: [],
            },
          })
        : Response.json(
            {
              error: "A aba selecionada está vazia.",
              code: "EMPTY_SHEET",
              sheetNames: ["Capa", "Itens"],
              selectedSheet: "Capa",
            },
            { status: 422 },
          ),
    );
  });
  vi.stubGlobal("fetch", fetchMock);
  renderCatalog();
  fireEvent.click(screen.getByRole("button", { name: "Importar CSV" }));
  fireEvent.change(screen.getByLabelText("Selecionar arquivo .xlsx"), {
    target: { files: [new File([], "catalogo.xlsx")] },
  });

  expect(
    await screen.findByText("A aba selecionada está vazia."),
  ).toBeVisible();
  const sheets = screen.getByRole("combobox", {
    name: "Selecionar aba da planilha",
  });
  expect(sheets).toHaveValue("Capa");
  fireEvent.change(sheets, { target: { value: "Itens" } });
  expect(
    await screen.findByText("Mapeamento de colunas (1 colunas)"),
  ).toBeVisible();
  expect(sheets).toHaveValue("Itens");
  expect(
    screen.queryByText("A aba selecionada está vazia."),
  ).not.toBeInTheDocument();
});

it("keeps four decimal places for sub-cent normalized prices in the CSV report", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) =>
      Promise.resolve(
        Response.json(
          url === "/api/offers/import"
            ? {
                report: {
                  dryRun: true,
                  totalRows: 2,
                  validRows: 2,
                  importedRows: 0,
                  errorRows: 0,
                  createdProducts: 0,
                  upsertedOffers: 2,
                  rows: [0.4, 1].map((cents, index) => ({
                    rowNumber: index + 2,
                    status: "valid",
                    action: "upsert_offer",
                    sku: null,
                    productName: "Seringa",
                    priceMode: "PUBLIC_PRICE",
                    packLabel: null,
                    normalizedUnitPriceCents: cents,
                    errors: [],
                  })),
                },
              }
            : { mappings: [], jobs: [] },
        ),
      ),
    ),
  );
  renderCatalog();
  fireEvent.click(screen.getByRole("button", { name: "Importar CSV" }));
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "product_name\nSeringa" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Validar CSV (simulação)" }),
  );

  expect(await screen.findByText("R$ 0,0040")).toBeVisible();
  expect(screen.getByText("R$ 0,01")).toBeVisible();
});

it("links the supplier CSV export endpoint", () => {
  renderCatalog();
  expect(screen.getByRole("link", { name: /exportar csv/i })).toHaveAttribute(
    "href",
    "/api/offers/export?supplierOrganizationId=supplier-1",
  );
});

it("caps minOrderQuantity at MAX_PG_INT32 and blocks overflow before submitting", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  renderCatalog();

  const minOrderInput = screen.getByRole("spinbutton") as HTMLInputElement;
  expect(minOrderInput).toHaveAttribute("max", "2147483647");

  fireEvent.change(minOrderInput, { target: { value: "2147483648" } });
  fireEvent.submit(minOrderInput.closest("form")!);

  expect(
    await screen.findByText(
      "Pedido mínimo deve ser um inteiro entre 1 e 2147483647.",
    ),
  ).toBeVisible();
  expect(fetchMock).not.toHaveBeenCalled();

  fetchMock.mockResolvedValue(Response.json({ offers: [offer] }));
  fireEvent.change(minOrderInput, { target: { value: "" } });
  fireEvent.submit(minOrderInput.closest("form")!);

  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/offers",
      expect.objectContaining({
        method: "POST",
        body: expect.stringContaining('"minOrderQuantity":1'),
      }),
    ),
  );
});

it("warns when editing a stale offer and only revalidates availability when confirmed or changed", async () => {
  const staleOffer: SupplierOfferRecord = {
    ...offer,
    availability: resolveOfferAvailability({
      status: "AVAILABLE",
      quantity: 25,
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
      source: "MANUAL",
    }),
  };
  const fetchMock = vi.fn().mockImplementation(() =>
    Promise.resolve(
      Response.json({
        offer: staleOffer,
        offers: [staleOffer],
      }),
    ),
  );
  vi.stubGlobal("fetch", fetchMock);

  render(
    <SupplierCatalogClient
      initialSuppliers={[
        {
          id: offer.supplierOrganizationId,
          legalName: "VetSul",
          tradeName: null,
          cnpj: "11222333000181",
          city: null,
          state: null,
        },
      ]}
      initialCategories={[]}
      initialProducts={[]}
      initialOffers={[staleOffer]}
    />,
  );

  fireEvent.click(screen.getByTitle("Editar oferta"));
  expect(
    screen.getByText(
      /Disponibilidade desatualizada \(expirada há mais de 7 dias\)/i,
    ),
  ).toBeVisible();

  // Saving without checking revalidation or editing availability omits availabilityStatus
  fireEvent.click(screen.getByRole("button", { name: "Salvar oferta" }));
  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/offers/offer-1",
      expect.objectContaining({ method: "PATCH" }),
    ),
  );
  const firstPatchCall = fetchMock.mock.calls.find(
    ([url, init]) => url === "/api/offers/offer-1" && init?.method === "PATCH",
  );
  expect(JSON.parse(String(firstPatchCall?.[1]?.body))).not.toHaveProperty(
    "availabilityStatus",
  );

  // Re-open edit and opt in to revalidation
  fireEvent.click(screen.getByTitle("Editar oferta"));
  fireEvent.click(
    screen.getByLabelText(/Revalidar disponibilidade selecionada ao salvar/i),
  );
  fireEvent.click(screen.getByRole("button", { name: "Salvar oferta" }));

  await waitFor(() => {
    const patchCalls = fetchMock.mock.calls.filter(
      ([url, init]) =>
        url === "/api/offers/offer-1" && init?.method === "PATCH",
    );
    expect(patchCalls.length).toBeGreaterThanOrEqual(2);
    expect(JSON.parse(String(patchCalls[1][1]?.body))).toMatchObject({
      availabilityStatus: "AVAILABLE",
    });
  });
});
