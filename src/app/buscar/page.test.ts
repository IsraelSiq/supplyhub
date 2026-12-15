import { expect, it, vi } from "vitest";
import { searchCatalog } from "@/modules/catalog";
import BuscarPage from "./page";

vi.mock("@/db", () => ({ getDb: vi.fn() }));
vi.mock("@/modules/catalog", () => ({
  BRAZILIAN_STATES: [],
  searchCatalog: vi.fn(),
}));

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
