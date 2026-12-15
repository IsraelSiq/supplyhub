// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import { Comparator } from "./comparator";
import { compare, type Supply } from "./comparison";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

it("mostra o frete sobre os itens realmente atribuídos no split", () => {
  const items = ["A", "B"].map((id) => ({
    id,
    description: id,
    quantity: "1",
    unit: "UN",
  }));
  const products = (rfqItemId: string, unitPriceCents: number) => ({
    id: rfqItemId,
    rfqItemId,
    unitPriceCents,
    availability: "AVAILABLE" as const,
    packQuantity: "1",
    packUnit: "UN",
    tiers: [],
  });
  const supplier = {
    freightType: "FIXED" as const,
    freightCents: 300,
    freeFreightAboveCents: 5000,
    deliveryDays: 1,
    minOrderCents: 0,
    terms: [],
    status: "SUBMITTED",
  };
  const offers = [
    {
      ...supplier,
      id: "1",
      supplierName: "Fornecedor 1",
      lines: [products("A", 2400), products("B", 3000)],
    },
    {
      ...supplier,
      id: "2",
      supplierName: "Fornecedor 2",
      lines: [products("B", 200)],
    },
  ] satisfies (Supply & {
    supplierName: string;
    deliveryDays: number;
    terms: never[];
    status: string;
  })[];
  const data = {
    rfq: { id: "rfq", status: "OPEN" },
    items,
    offers,
    plans: compare(items, offers),
  };
  render(
    <Comparator
      data={data as unknown as ComponentProps<typeof Comparator>["data"]}
      today="2026-01-01"
    />,
  );
  const conditions = () =>
    within(screen.getByRole("row", { name: /^Condições/ })).getAllByRole(
      "cell",
    )[0];
  expect(conditions()).toHaveTextContent(/Frete Fixo.*0,00/);
  fireEvent.click(
    screen.getByRole("button", { name: /Melhor combinação por item/ }),
  );
  expect(conditions()).toHaveTextContent(/Frete Fixo.*3,00/);
});
