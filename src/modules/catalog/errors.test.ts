import { describe, expect, it } from "vitest";
import { toCatalogErrorResponse } from "./errors";
import { createCategorySchema } from "./schemas";

describe("toCatalogErrorResponse", () => {
  it("detalha a chave inválida do attributeSchema e a regra quebrada", async () => {
    const parsed = createCategorySchema.safeParse({
      segmentId: "1f519990-a3d4-4684-b930-4f952c2a3250",
      name: "Sacos",
      attributeSchema: {
        "tipo-atributo": { label: "Tipo", type: "text" },
      },
    });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;

    const response = toCatalogErrorResponse(parsed.error);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: {
        code: "VALIDATION_ERROR",
        message: "Dados inválidos na requisição.",
        details: [
          {
            path: "attributeSchema.tipo-atributo",
            message:
              'Chave "tipo-atributo" inválida: Chave deve começar por letra e usar apenas letras, números e sublinhado.',
          },
        ],
      },
    });
  });
});
