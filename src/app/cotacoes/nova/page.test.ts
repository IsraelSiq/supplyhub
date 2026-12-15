// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import Page from "./page";

vi.mock("@/db", () => ({
  getDb: () => ({
    select: () => ({ from: () => ({ orderBy: async () => [] }) }),
  }),
}));
vi.mock("@/modules/auth-orgs/http", () => ({
  requireSession: async () => ({}),
}));
vi.mock("@/modules/auth-orgs/company", () => ({
  getCompany: async () => ({
    company: {
      isBuyer: true,
      cep: "90450000",
      state: "RS",
      city: "Porto Alegre",
    },
  }),
}));
vi.mock("@/modules/auth-orgs/viewer", () => ({
  getViewer: async () => ({ isBuyer: true, role: "BUYER_AGENT" }),
}));
vi.mock("@/modules/catalog", () => ({
  searchCatalog: async () => ({
    items: [
      { id: "paper", name: "Papel A4", baseUnit: "UN", eligibleOffers: [] },
    ],
  }),
}));

afterEach(cleanup);

it.each([
  [{ cep: "01001-000" }, ["01001000", "SP", ""]],
  [{ cep: "90450-000" }, ["90450000", "RS", "Porto Alegre"]],
  [
    { cep: "01001-000", uf: "RS", cidade: "Porto Alegre" },
    ["01001000", "SP", ""],
  ],
  [{ uf: "SP", cidade: "São Paulo" }, ["", "SP", "São Paulo"]],
  [{}, ["90450000", "RS", "Porto Alegre"]],
] as const)(
  "prefills coherent delivery fields for catalog origin %j",
  async (location, [cep, state, city]) => {
    render(
      await Page({
        searchParams: Promise.resolve({
          produto: "f1066685-00d0-4eba-92df-57a0d4f611fd",
          ...location,
        }),
      }),
    );
    expect(screen.getByLabelText("CEP de entrega")).toHaveValue(cep);
    expect(screen.getByLabelText("UF", { exact: true })).toHaveValue(state);
    expect(screen.getByLabelText(/^Cidade/)).toHaveValue(city);
  },
);
