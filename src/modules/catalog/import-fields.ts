export const CATALOG_IMPORT_TARGET_FIELDS = [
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
  "reference_price_cents",
  "min_order_quantity",
  "tiers",
  "restricted",
  "is_active",
  "attributes",
  "availability_status",
  "availability_quantity",
] as const;

export type CatalogImportTargetField =
  (typeof CATALOG_IMPORT_TARGET_FIELDS)[number] | `attr.${string}`;
