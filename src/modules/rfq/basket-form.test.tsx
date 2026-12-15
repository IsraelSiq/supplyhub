// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { BasketForm } from "./basket-form";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each([true, false])(
  "preselects the catalog supplier only if eligible (%s)",
  async (eligible) => {
    const suppliers = [
      { id: "fallback", name: "Outro fornecedor", matched: 1, exact: 1 },
      ...(eligible
        ? [{ id: "preferred", name: "Papelaria", matched: 1, exact: 1 }]
        : []),
    ];
    const fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ maxSuppliers: 3, suppliers }),
    });
    vi.stubGlobal("fetch", fetch);
    render(
      <BasketForm
        categories={[]}
        initial={{
          title: "Cotação: Papel A4",
          cep: "01001-000",
          state: "SP",
          city: "São Paulo",
          items: [
            {
              productId: "paper",
              description: "Papel A4",
              unit: "UN",
              quantity: 1,
            },
          ],
          preferredSupplier: { id: "preferred", name: "Papelaria" },
        }}
      />,
    );

    const button = screen.getByRole("button", {
      name: "Ver fornecedores elegíveis",
    });
    fireEvent.submit(button.closest("form")!);
    expect(fetch).toHaveBeenCalledWith(
      "/api/rfqs/match",
      expect.objectContaining({
        body: expect.stringContaining('"productId":"paper"'),
      }),
    );
    await screen.findByRole("button", { name: "Enviar cotação" });
    expect(
      screen.getByRole("checkbox", { name: /Outro fornecedor/ }),
    ).not.toBeChecked();
    if (eligible) {
      expect(screen.getByRole("checkbox", { name: /Papelaria/ })).toBeChecked();
    } else {
      expect(
        screen.queryByRole("checkbox", { name: /Papelaria/ }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByText(/Este fornecedor não é elegível/),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Enviar cotação" }),
      ).toBeDisabled();
    }
  },
);
