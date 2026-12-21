import { describe, expect, it } from "vitest";
import {
  exportSupplierCatalogCsv,
  MAX_CSV_EXPORT_ROWS,
  SUPPLIER_CATALOG_CSV_HEADER,
} from "./csv-export";
import { parseCsvMatrix, validateCatalogCsv } from "./csv-import";
import { resolveOfferAvailability } from "./availability";
import type { SupplierOfferRecord } from "./offers";

function offer(
  overrides: Partial<SupplierOfferRecord> = {},
): SupplierOfferRecord {
  return {
    id: "offer-1",
    supplierOrganizationId: "supplier-1",
    supplierName: "VetSul",
    productId: "11111111-1111-4111-8111-111111111111",
    productName: 'Luva "Premium", tamanho G',
    productBrand: "SafeHand",
    productBaseUnit: "UN",
    productGtinEan: "07891234567001",
    productNcm: "40151900",
    productRestricted: true,
    segmentSlug: "saude-animal",
    categorySlug: "uso-clinico",
    categoryName: "Uso clínico",
    sku: "VS-LUVA-G",
    priceMode: "PUBLIC_PRICE",
    referencePriceCents: 5290,
    packUnit: "CX",
    packQuantity: 100,
    packLabel: "cx c/ 100 un",
    normalizedUnitPriceCents: 52.9,
    minOrderQuantity: 2,
    isActive: true,
    availability: resolveOfferAvailability({
      status: "UNKNOWN",
      quantity: null,
      updatedAt: null,
      source: "MANUAL",
    }),
    tiers: [
      {
        minQuantity: 1,
        maxQuantity: 9,
        unitPriceCents: 5290,
        normalizedUnitPriceCents: 52.9,
      },
      {
        minQuantity: 10,
        maxQuantity: null,
        unitPriceCents: 4500,
        normalizedUnitPriceCents: 45,
      },
    ],
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

describe("exportSupplierCatalogCsv", () => {
  it("exports only the documented header for an empty catalog", () => {
    expect(exportSupplierCatalogCsv([])).toBe(SUPPLIER_CATALOG_CSV_HEADER);
  });

  it("preserves UTF-8, leading zeros, quoting, units, prices and tiers in an import-compatible row", () => {
    const csv = exportSupplierCatalogCsv([offer()]);
    const { rows } = parseCsvMatrix(csv);

    expect(rows[0].cells).toEqual(SUPPLIER_CATALOG_CSV_HEADER.split(","));
    expect(rows[1].cells).toEqual([
      "VS-LUVA-G",
      "11111111-1111-4111-8111-111111111111",
      'Luva "Premium", tamanho G',
      "SafeHand",
      "saude-animal",
      "uso-clinico",
      "07891234567001",
      "40151900",
      "UN",
      "CX",
      "100",
      "PUBLIC_PRICE",
      "52.90",
      "2",
      "1-9:52.90|10+:45.00",
      "true",
      "true",
    ]);

    const validated = validateCatalogCsv(csv);
    expect(validated.parsedRows[0].report.status).toBe("valid");
    expect(validated.parsedRows[0].data).toMatchObject({
      sku: "VS-LUVA-G",
      productId: "11111111-1111-4111-8111-111111111111",
      productName: 'Luva "Premium", tamanho G',
      gtinEan: "07891234567001",
      ncm: "40151900",
      baseUnit: "UN",
      packUnit: "CX",
      packQuantity: 100,
      referencePriceCents: 5290,
      minOrderQuantity: 2,
      restricted: true,
      isActive: true,
    });
    expect(validated.parsedRows[0].data?.tiers).toEqual([
      { minQuantity: 1, maxQuantity: 9, unitPriceCents: 5290 },
      { minQuantity: 10, maxQuantity: null, unitPriceCents: 4500 },
    ]);
  });

  it("keeps ON_QUOTE private-price fields empty", () => {
    const csv = exportSupplierCatalogCsv([
      offer({
        priceMode: "ON_QUOTE",
        referencePriceCents: null,
        tiers: [],
      }),
    ]);
    const { rows } = parseCsvMatrix(csv);
    expect(rows[1].cells[11]).toBe("ON_QUOTE");
    expect(rows[1].cells[12]).toBe("");
    expect(rows[1].cells[14]).toBe("");
  });

  it("neutralizes spreadsheet formulas without corrupting values on reimport", () => {
    const csv = exportSupplierCatalogCsv([
      offer({
        sku: '=HYPERLINK("https://evil.example")',
        productName: "'=already-protected",
        packUnit: "-CX",
      }),
    ]);
    const { rows } = parseCsvMatrix(csv);
    expect(rows[1].cells[0]).toBe('\'=HYPERLINK("https://evil.example")');
    expect(rows[1].cells[2]).toBe("''=already-protected");
    expect(rows[1].cells[9]).toBe("'-CX");

    const validated = validateCatalogCsv(csv);
    expect(validated.parsedRows[0].report.status).toBe("valid");
    expect(validated.parsedRows[0].data).toMatchObject({
      sku: '=HYPERLINK("https://evil.example")',
      productName: "'=already-protected",
      packUnit: "-CX",
    });
  });

  it("accepts a large export at the documented row limit", () => {
    const offers = Array.from({ length: MAX_CSV_EXPORT_ROWS }, (_, index) =>
      offer({ id: `offer-${index}`, sku: `SKU-${index}` }),
    );
    const csv = exportSupplierCatalogCsv(offers);
    expect(parseCsvMatrix(csv).rows).toHaveLength(MAX_CSV_EXPORT_ROWS + 1);
  });

  it("rejects exports above the row limit", () => {
    const offers = Array.from({ length: MAX_CSV_EXPORT_ROWS + 1 }, (_, index) =>
      offer({ id: `offer-${index}` }),
    );
    expect(() => exportSupplierCatalogCsv(offers)).toThrowError(
      expect.objectContaining({
        code: "CSV_EXPORT_TOO_LARGE",
        status: 413,
      }),
    );
  });
});
