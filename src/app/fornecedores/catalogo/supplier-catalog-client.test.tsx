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
