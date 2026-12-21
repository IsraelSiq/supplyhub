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

it("sends the draft's initial general notes unless the buyer changes them", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        maxSuppliers: 3,
        suppliers: [
          { id: "supplier", name: "Papelaria", matched: 1, exact: 1 },
        ],
      }),
    })
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({ id: "rfq-id", invites: [] }),
    });
  vi.stubGlobal("fetch", fetch);
  render(
    <BasketForm
      categories={[]}
      initial={{
        draftId: "draft-id",
        title: "Recotação · Compra",
        cep: "01001-000",
        state: "SP",
        city: "São Paulo",
        notes: "Observações copiadas da cotação anterior.",
        items: [
          {
            productId: "paper",
            description: "Papel A4",
            unit: "UN",
            quantity: 1,
          },
        ],
      }}
    />,
  );

  expect(screen.getByLabelText(/Observações/)).toHaveValue(
    "Observações copiadas da cotação anterior.",
  );
  const form = screen
    .getByRole("button", { name: "Ver fornecedores elegíveis" })
    .closest("form")!;
  fireEvent.submit(form);
  await screen.findByRole("button", {
    name: "Enviar cotação",
  });
  fireEvent.change(screen.getByLabelText(/Prazo para resposta/), {
    target: { value: "2099-01-01T10:00" },
  });
  fireEvent.click(screen.getByRole("checkbox", { name: /Papelaria/ }));
  fireEvent.submit(form);
  await screen.findByText(/Cotação enviada/);

  const body = JSON.parse(String(fetch.mock.calls[1][1]?.body)) as {
    notes?: string;
    draftId?: string;
  };
  expect(body).toMatchObject({
    draftId: "draft-id",
    notes: "Observações copiadas da cotação anterior.",
  });
});
