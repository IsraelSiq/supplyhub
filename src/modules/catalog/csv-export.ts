import { CatalogError } from "./errors";
import type { SupplierOfferRecord } from "./offers";
import { neutralizeSpreadsheetFormula } from "./spreadsheet-safety";

export const SUPPLIER_CATALOG_CSV_HEADER = [
  "sku",
  "product_id",
  "product_name",
  "brand",
  "segment_slug",
  "category_slug",
  "gtin_ean",
  "ncm",
  "base_unit",
  "pack_unit",
  "pack_quantity",
  "price_mode",
  "reference_price",
  "min_order_quantity",
  "tiers",
  "restricted",
  "is_active",
].join(",");

export const MAX_CSV_EXPORT_ROWS = 10_000;

function escapeCsvCell(value: string | number | boolean | null): string {
  if (value === null) return "";
  const text = String(value);
  const safeText = neutralizeSpreadsheetFormula(text);
  if (!/[",\r\n]/.test(safeText)) return safeText;
  return `"${safeText.replaceAll('"', '""')}"`;
}

function formatPrice(cents: number | null): string {
  return cents === null ? "" : (cents / 100).toFixed(2);
}

function formatQuantity(quantity: number): string {
  return String(Number(quantity.toFixed(3)));
}

function formatTiers(offer: SupplierOfferRecord): string {
  return offer.tiers
    .map(
      (tier) =>
        `${tier.minQuantity}${tier.maxQuantity === null ? "+" : `-${tier.maxQuantity}`}:${formatPrice(tier.unitPriceCents)}`,
    )
    .join("|");
}

export function supplierOfferToCsvRow(offer: SupplierOfferRecord): string {
  return [
    offer.sku,
    offer.productId,
    offer.productName,
    offer.productBrand,
    offer.segmentSlug,
    offer.categorySlug,
    offer.productGtinEan,
    offer.productNcm,
    offer.productBaseUnit,
    offer.packUnit,
    formatQuantity(offer.packQuantity),
    offer.priceMode,
    formatPrice(offer.referencePriceCents),
    offer.minOrderQuantity,
    formatTiers(offer),
    offer.productRestricted,
    offer.isActive,
  ]
    .map(escapeCsvCell)
    .join(",");
}

export function exportSupplierCatalogCsv(
  offers: readonly SupplierOfferRecord[],
  maxRows = MAX_CSV_EXPORT_ROWS,
): string {
  if (offers.length > maxRows) {
    throw new CatalogError(
      "CSV_EXPORT_TOO_LARGE",
      `A exportação excede o limite de ${maxRows.toLocaleString("pt-BR")} ofertas. Use os filtros productId, priceMode ou activeOnly para exportar em partes.`,
      413,
    );
  }
  return [
    SUPPLIER_CATALOG_CSV_HEADER,
    ...offers.map(supplierOfferToCsvRow),
  ].join("\r\n");
}
