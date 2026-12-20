// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { listSegmentsWithCategories } from "@/modules/catalog";
import SegmentosPage from "./page";

vi.mock("@/db", () => ({ getDb: vi.fn() }));
vi.mock("@/modules/catalog", () => ({
  listSegmentsWithCategories: vi.fn(),
}));

afterEach(cleanup);

it("renders live segments and categories from Postgres including newly created restricted ones", async () => {
  vi.mocked(listSegmentsWithCategories).mockResolvedValue([
    {
      id: "seg-1",
      slug: "saude-animal",
      name: "Saúde animal",
      description: "Insumos clínicos",
      isRegulated: true,
      categories: [
        {
          id: "cat-new",
          slug: "vacinas-qa",
          name: "Vacinas QA",
          restrictionLevel: "RESTRICTED",
          requiredBuyerDocTypes: ["CRMV"],
          productCount: 1,
        },
      ],
    },
  ]);

  render(await SegmentosPage());

  expect(screen.getByText("Saúde animal")).toBeInTheDocument();
  expect(screen.getByText("Vacinas QA")).toBeInTheDocument();
  expect(screen.getByText("(1 produto)")).toBeInTheDocument();
  expect(screen.getByText("Venda restrita")).toBeInTheDocument();
});
