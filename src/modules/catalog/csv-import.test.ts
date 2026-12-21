import { describe, expect, it } from "vitest";
import {
  CSV_TEMPLATE,
  detectCsvDelimiter,
  parseCsvMatrix,
  parseTiersString,
  validateCatalogCsv,
} from "./csv-import";
import { computeOfferPricing } from "./offers";

describe("CSV parser and delimiter detection", () => {
  it("auto-detects semicolon delimiter used by PT-BR Excel exports", () => {
    const csv =
      "sku;produto;categoria;embalagem;qtd_embalagem;preco\nSKU-1;Luva M;uso-clinico;CX;100;49,90";
    expect(detectCsvDelimiter(csv)).toBe(";");
    const { delimiter, rows } = parseCsvMatrix(csv);
    expect(delimiter).toBe(";");
    expect(rows).toHaveLength(2);
    expect(rows[1].cells).toEqual([
      "SKU-1",
      "Luva M",
      "uso-clinico",
      "CX",
      "100",
      "49,90",
    ]);
  });

  it("handles UTF-8 BOM, quoted values with commas, and escaped quotes", () => {
    const csv =
      '\uFEFFsku,product_name,pack_unit,pack_quantity\r\n"A,1","Luva ""Premium"", M",CX,100';
    const { rows } = parseCsvMatrix(csv);
    expect(rows[0].cells[0]).toBe("sku");
    expect(rows[1].cells).toEqual(["A,1", 'Luva "Premium", M', "CX", "100"]);
  });
});

describe("parseTiersString", () => {
  it("parses pipe-separated volume discount tiers with BRL prices", () => {
    const { tiers, errors } = parseTiersString(
      "1-9:52,90|10-49:48.90|50+:45,00",
    );
    expect(errors).toEqual([]);
    expect(tiers).toEqual([
      { minQuantity: 1, maxQuantity: 9, unitPriceCents: 5290 },
      { minQuantity: 10, maxQuantity: 49, unitPriceCents: 4890 },
      { minQuantity: 50, maxQuantity: null, unitPriceCents: 4500 },
    ]);
  });

  it("reports overlapping tiers", () => {
    const { errors } = parseTiersString("1-20:50.00|10-30:45.00");
    expect(errors.length).toBeGreaterThan(0);
  });

  it("accepts the maximum PostgreSQL integer price and rejects larger tier prices", () => {
    expect(parseTiersString("1+:21474836.47")).toEqual({
      tiers: [
        { minQuantity: 1, maxQuantity: null, unitPriceCents: 2147483647 },
      ],
      errors: [],
    });
    expect(parseTiersString("1+:21474836.48")).toEqual({
      tiers: [],
      errors: [expect.stringContaining("excede o máximo")],
    });
  });

  it("accepts the maximum PostgreSQL integer quantity and rejects larger tier quantities", () => {
    expect(parseTiersString("1-2147483647:10.00")).toEqual({
      tiers: [
        { minQuantity: 1, maxQuantity: 2147483647, unitPriceCents: 1000 },
      ],
      errors: [],
    });
    expect(parseTiersString("2147483648+:10.00")).toEqual({
      tiers: [],
      errors: [expect.stringContaining("excede o máximo")],
    });
    expect(parseTiersString("1-2147483648:10.00")).toEqual({
      tiers: [],
      errors: [expect.stringContaining("excede o máximo")],
    });
  });
});

describe("validateCatalogCsv", () => {
  it("checks the integer limit for min_order_quantity", () => {
    const { parsedRows } = validateCatalogCsv(
      "product_name,price_mode,min_order_quantity\nQtd máxima,ON_QUOTE,2147483647\nQtd excessiva,ON_QUOTE,2147483648",
    );

    expect(parsedRows[0].data?.minOrderQuantity).toBe(2147483647);
    expect(parsedRows[1].data).toBeNull();
    expect(parsedRows[1].report.errors).toContainEqual(
      expect.stringContaining("min_order_quantity excede o máximo"),
    );
  });

  it.each([
    ["reference_price", "21474836.47", "21474836.48"],
    ["reference_price_cents", "2147483647", "2147483648"],
  ])(
    "checks the integer price limit for %s",
    (column, atLimit, exceedsLimit) => {
      const { parsedRows } = validateCatalogCsv(
        `product_name,price_mode,${column}\nPreço máximo,PUBLIC_PRICE,${atLimit}\nPreço excessivo,PUBLIC_PRICE,${exceedsLimit}`,
      );

      expect(parsedRows[0].data?.referencePriceCents).toBe(2147483647);
      expect(parsedRows[1].data).toBeNull();
      expect(parsedRows[1].report.errors).toContainEqual(
        expect.stringContaining(`${column} excede o máximo`),
      );
    },
  );
  it("validates the built-in CSV template cleanly and computes normalized unit prices", () => {
    const { parsedRows } = validateCatalogCsv(CSV_TEMPLATE);
    expect(parsedRows).toHaveLength(2);

    const row1 = parsedRows[0];
    expect(row1.report.status).toBe("valid");
    expect(row1.data?.priceMode).toBe("PUBLIC_PRICE");
    expect(row1.data?.referencePriceCents).toBe(5290);
    expect(row1.data?.normalizedUnitPriceCents).toBe(52.9);
    expect(row1.data?.tiers).toHaveLength(3);

    const row2 = parsedRows[1];
    expect(row2.report.status).toBe("valid");
    expect(row2.data?.priceMode).toBe("ON_QUOTE");
    expect(row2.data?.normalizedUnitPriceCents).toBeNull();
  });

  it("validates optional product_id and is_active columns", () => {
    const valid = validateCatalogCsv(
      "product_id,product_name,price_mode,reference_price,is_active\nAAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA,Produto,PUBLIC_PRICE,10.00,false",
    );
    expect(valid.parsedRows[0].report.status).toBe("valid");
    expect(valid.parsedRows[0].data).toMatchObject({
      productId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      isActive: false,
    });

    const invalid = validateCatalogCsv(
      "product_id,product_name,price_mode,reference_price,is_active\nnot-a-uuid,Produto,PUBLIC_PRICE,10.00,perhaps",
    );
    expect(invalid.parsedRows[0].report.status).toBe("error");
    expect(invalid.parsedRows[0].report.errors).toEqual(
      expect.arrayContaining([
        "product_id deve ser um UUID válido.",
        'is_active inválido ("perhaps"). Use true ou false.',
      ]),
    );
  });

  it("produces line-by-line errors for malformed rows without failing valid rows", () => {
    const csv = [
      "sku,product_name,category_slug,gtin_ean,base_unit,pack_unit,pack_quantity,price_mode,reference_price",
      "OK-1,Papel A4,papelaria,7891234567895,UN,RESMA,500,PUBLIC_PRICE,25.00",
      "ERR-1,Produto ruim,papelaria,123,CAIXA,CX,0,PUBLIC_PRICE,",
    ].join("\n");

    const { parsedRows } = validateCatalogCsv(csv);
    expect(parsedRows[0].report.status).toBe("valid");
    expect(parsedRows[0].report.normalizedUnitPriceCents).toBe(5);

    expect(parsedRows[1].report.status).toBe("error");
    expect(parsedRows[1].report.rowNumber).toBe(3);
    expect(parsedRows[1].report.errors.length).toBeGreaterThanOrEqual(3);
  });
});

describe("computeOfferPricing", () => {
  it("normalizes PUBLIC_PRICE offers and returns null normalized price for ON_QUOTE", () => {
    const pub = computeOfferPricing({
      priceMode: "PUBLIC_PRICE",
      referencePriceCents: 2890,
      packUnit: "RESMA",
      packQuantity: 500,
      baseUnit: "UN",
      tiers: [],
    });
    expect(pub.packLabel).toBe("resma c/ 500 un");
    expect(pub.normalizedUnitPriceCents).toBe(5.78);

    const quote = computeOfferPricing({
      priceMode: "ON_QUOTE",
      referencePriceCents: 2890,
      packUnit: "CX",
      packQuantity: 100,
      baseUnit: "UN",
      tiers: [{ minQuantity: 1, maxQuantity: null, unitPriceCents: 2500 }],
    });
    expect(quote.normalizedUnitPriceCents).toBeNull();
    expect(quote.tiers).toEqual([]);
  });

  it("rejeita CSV com aspas sem fechamento ou colunas excedentes", () => {
    expect(() =>
      validateCatalogCsv(
        'product_name,price_mode\n"Produto sem fechar,ON_QUOTE',
      ),
    ).toThrow(/aspas/i);

    const extraCols = validateCatalogCsv(
      "product_name,price_mode,reference_price\nLuva,PUBLIC_PRICE,52,90",
    );
    expect(extraCols.parsedRows[0].report.status).toBe("error");
    expect(
      extraCols.parsedRows[0].report.errors.some((e) =>
        e.includes("mais colunas"),
      ),
    ).toBe(true);
  });

  it("rejeita pack_quantity < 0,001 e campos acima do limite de coluna", () => {
    const csv = [
      "sku,product_name,pack_unit,pack_quantity,price_mode,reference_price",
      `${"X".repeat(65)},Produto teste,UN,0.0004,PUBLIC_PRICE,10.00`,
    ].join("\n");
    const result = validateCatalogCsv(csv);
    expect(result.parsedRows[0].report.status).toBe("error");
    expect(
      result.parsedRows[0].report.errors.some((e) => e.includes("0,001")),
    ).toBe(true);
    expect(
      result.parsedRows[0].report.errors.some((e) => e.includes("sku")),
    ).toBe(true);
  });
});
