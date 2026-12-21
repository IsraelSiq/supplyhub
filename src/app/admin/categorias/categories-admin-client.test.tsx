// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CategoriesAdminClient } from "./categories-admin-client";

const segment = {
  id: "1f519990-a3d4-4684-b930-4f952c2a3250",
  slug: "insumos",
  name: "Insumos",
  description: null,
  isRegulated: false,
};
const category = {
  id: "25a4629e-fcd3-4f85-a3ba-264c09c5ad2b",
  segmentId: segment.id,
  parentId: null,
  slug: "sacos",
  name: "Sacos",
  attributeSchema: {
    peso: { label: "Peso", type: "number" as const, unit: "kg" },
  },
  restrictionLevel: "NONE" as const,
  requiredBuyerDocTypes: [],
  createdAt: new Date(),
  updatedAt: new Date(),
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Categorias: atributos técnicos", () => {
  it.each([
    [" peso ", "Carga", 'A chave "peso" está repetida'],
    ["carga", "", "Preencha a chave e o rótulo do atributo 2."],
    ["", "Carga", "Preencha a chave e o rótulo do atributo 2."],
    [
      "tipo-atributo",
      "Tipo",
      'A chave "tipo-atributo" do atributo 2 é inválida: use apenas letras, números e sublinhado',
    ],
  ])(
    "preserva a edição e impede salvar a linha inválida (%j, %j)",
    async (key, label, message) => {
      const fetch = vi
        .fn()
        .mockResolvedValueOnce(Response.json({ category }))
        .mockResolvedValueOnce(Response.json({ categories: [category] }));
      vi.stubGlobal("fetch", fetch);
      render(
        <CategoriesAdminClient
          initialSegments={[segment]}
          initialCategories={[category]}
        />,
      );
      fireEvent.click(screen.getByTitle("Editar categoria"));
      fireEvent.click(
        screen.getByRole("button", { name: "Adicionar atributo" }),
      );

      const [, newKey] = screen.getAllByPlaceholderText("chave (ex: especie)");
      const [originalLabel, newLabel] = screen.getAllByPlaceholderText("Label");
      fireEvent.change(newKey, { target: { value: key } });
      fireEvent.change(newLabel, { target: { value: label } });
      const save = screen.getByRole("button", { name: "Salvar alterações" });
      fireEvent.click(save);

      expect(screen.getByRole("alert")).toHaveTextContent(message);
      expect(fetch).not.toHaveBeenCalled();
      expect(originalLabel).toHaveValue("Peso");
      expect(newKey).toHaveValue(key);
      expect(newLabel).toHaveValue(label);

      fireEvent.change(newKey, { target: { value: " carga " } });
      fireEvent.change(newLabel, { target: { value: "Carga" } });
      fireEvent.click(save);

      expect(fetch).toHaveBeenNthCalledWith(
        1,
        `/api/categories/${category.id}`,
        expect.objectContaining({ method: "PATCH" }),
      );
      const payload = JSON.parse(fetch.mock.calls[0][1].body);
      expect(payload.attributeSchema).toEqual({
        peso: { label: "Peso", type: "number", unit: "kg" },
        carga: { label: "Carga", type: "text" },
      });
      await waitFor(() =>
        expect(screen.getByRole("status")).toHaveTextContent(
          'Categoria "Sacos" atualizada.',
        ),
      );
    },
  );
});
