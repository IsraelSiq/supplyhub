import { describe, expect, it } from "vitest";
import { toCatalogErrorResponse } from "./errors";
import {
  createCategorySchema,
  createOfferSchema,
  MAX_PG_INT32,
  updateOfferSchema,
} from "./schemas";

const VALID_UUID = "1f519990-a3d4-4684-b930-4f952c2a3250";

describe("toCatalogErrorResponse", () => {
  it("detalha a chave inválida do attributeSchema e a regra quebrada", async () => {
    const parsed = createCategorySchema.safeParse({
      segmentId: VALID_UUID,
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

  it("mapeia erro Postgres 22003 (numeric_value_out_of_range) para HTTP 400", async () => {
    const direct = toCatalogErrorResponse({ code: "22003" });
    expect(direct.status).toBe(400);
    await expect(direct.json()).resolves.toEqual({
      error: {
        code: "NUMERIC_OUT_OF_RANGE",
        message: "Valor numérico fora do limite permitido.",
      },
    });

    const nested = toCatalogErrorResponse({ cause: { code: "22003" } });
    expect(nested.status).toBe(400);
    await expect(nested.json()).resolves.toEqual({
      error: {
        code: "NUMERIC_OUT_OF_RANGE",
        message: "Valor numérico fora do limite permitido.",
      },
    });
  });
});

describe("offer schemas int32 bounds", () => {
  const baseCreate = {
    supplierOrganizationId: VALID_UUID,
    productId: VALID_UUID,
    priceMode: "PUBLIC_PRICE" as const,
    referencePriceCents: 1000,
    minOrderQuantity: 1,
  };

  it("accepts MAX_PG_INT32 and rejects overflow in createOfferSchema and updateOfferSchema", () => {
    expect(
      createOfferSchema.safeParse({
        ...baseCreate,
        minOrderQuantity: MAX_PG_INT32,
        referencePriceCents: MAX_PG_INT32,
        tiers: [
          {
            minQuantity: 1,
            maxQuantity: MAX_PG_INT32,
            unitPriceCents: MAX_PG_INT32,
          },
        ],
      }).success,
    ).toBe(true);

    expect(
      createOfferSchema.safeParse({
        ...baseCreate,
        minOrderQuantity: MAX_PG_INT32 + 1,
      }).success,
    ).toBe(false);

    expect(
      createOfferSchema.safeParse({
        ...baseCreate,
        referencePriceCents: MAX_PG_INT32 + 1,
      }).success,
    ).toBe(false);

    expect(
      createOfferSchema.safeParse({
        ...baseCreate,
        tiers: [
          {
            minQuantity: MAX_PG_INT32 + 1,
            maxQuantity: null,
            unitPriceCents: 100,
          },
        ],
      }).success,
    ).toBe(false);

    expect(
      updateOfferSchema.safeParse({ minOrderQuantity: MAX_PG_INT32 }).success,
    ).toBe(true);
    expect(
      updateOfferSchema.safeParse({ minOrderQuantity: MAX_PG_INT32 + 1 })
        .success,
    ).toBe(false);
    expect(
      updateOfferSchema.safeParse({ referencePriceCents: MAX_PG_INT32 + 1 })
        .success,
    ).toBe(false);
  });
});
