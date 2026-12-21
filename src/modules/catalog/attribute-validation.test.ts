import { describe, expect, it } from "vitest";
import type { AttributeSchema } from "@/db/schema/catalog";
import {
  coerceAndValidateCsvAttributes,
  validateProductAttributes,
  validateProductAttributesDetailed,
} from "./attribute-validation";

const vetSchema: AttributeSchema = {
  principio_ativo: { label: "Princípio ativo", type: "text", required: true },
  dosagem_mg: {
    label: "Dosagem",
    type: "number",
    unit: "mg",
    required: true,
  },
  controlado: { label: "Controlado", type: "boolean", required: true },
  especie: {
    label: "Espécie",
    type: "select",
    options: ["Cães", "Gatos", "Bovinos"],
    required: true,
  },
  observacao: { label: "Observação", type: "text" },
};

const officeSchema: AttributeSchema = {
  gramatura: { label: "Gramatura", type: "number", unit: "g/m²" },
  formato: {
    label: "Formato",
    type: "select",
    options: ["A4", "A3", "Carta"],
    required: true,
  },
};

describe("attribute_schema validation (#28)", () => {
  it("accepts valid attributes across independent categories without imposing global fields", () => {
    expect(
      validateProductAttributesDetailed(
        {
          principio_ativo: "Amoxicilina",
          dosagem_mg: 250,
          controlado: false,
          especie: "Cães",
          extra_livre: "permitido",
        },
        vetSchema,
      ),
    ).toEqual([]);

    expect(
      validateProductAttributesDetailed(
        { formato: "A4", gramatura: 75 },
        officeSchema,
      ),
    ).toEqual([]);
  });

  it("returns readable per-field errors for missing required attributes", () => {
    const issues = validateProductAttributesDetailed(
      { principio_ativo: "   ", observacao: "ok" },
      vetSchema,
    );
    expect(issues).toEqual([
      {
        field: "principio_ativo",
        label: "Princípio ativo",
        code: "REQUIRED",
        message: 'Atributo obrigatório "Princípio ativo" não informado.',
      },
      {
        field: "dosagem_mg",
        label: "Dosagem",
        code: "REQUIRED",
        message: 'Atributo obrigatório "Dosagem" não informado.',
      },
      {
        field: "controlado",
        label: "Controlado",
        code: "REQUIRED",
        message: 'Atributo obrigatório "Controlado" não informado.',
      },
      {
        field: "especie",
        label: "Espécie",
        code: "REQUIRED",
        message: 'Atributo obrigatório "Espécie" não informado.',
      },
    ]);
  });

  it("validates text, number, boolean, and select options", () => {
    const issues = validateProductAttributesDetailed(
      {
        principio_ativo: 123 as unknown as string,
        dosagem_mg: "250" as unknown as number,
        controlado: "sim" as unknown as boolean,
        especie: "Equinos",
      },
      vetSchema,
    );
    expect(issues.map((i) => [i.field, i.code])).toEqual([
      ["principio_ativo", "INVALID_TYPE"],
      ["dosagem_mg", "INVALID_TYPE"],
      ["controlado", "INVALID_TYPE"],
      ["especie", "INVALID_OPTION"],
    ]);
    expect(
      validateProductAttributes({ formato: "Ofício" }, officeSchema),
    ).toEqual(['Atributo "Formato" deve ser uma das opções: A4, A3, Carta.']);
  });

  it("coerces and validates CSV attributes against the category schema", () => {
    const valid = coerceAndValidateCsvAttributes(
      {
        principio_ativo: "Ivermectina",
        dosagem_mg: "12,5",
        controlado: "sim",
        especie: "Bovinos",
      },
      vetSchema,
    );
    expect(valid.issues).toEqual([]);
    expect(valid.attributes).toEqual({
      principio_ativo: "Ivermectina",
      dosagem_mg: 12.5,
      controlado: true,
      especie: "Bovinos",
    });

    const invalid = coerceAndValidateCsvAttributes(
      {
        principio_ativo: "Ivermectina",
        dosagem_mg: "abc",
        controlado: "talvez",
        especie: "Peixes",
      },
      vetSchema,
    );
    expect(invalid.issues.map((i) => [i.field, i.code])).toEqual([
      ["dosagem_mg", "INVALID_TYPE"],
      ["controlado", "INVALID_TYPE"],
      ["especie", "INVALID_OPTION"],
    ]);
  });
});
