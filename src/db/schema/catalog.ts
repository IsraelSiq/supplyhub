import {
  boolean,
  char,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  uniqueIndex,
  uuid,
  varchar,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { organizations } from "./auth-orgs";
import { id, timestamps } from "./columns";
import { baseUnit, documentType, priceMode, restrictionLevel } from "./enums";

export type AttributeSchema = Record<
  string,
  {
    label: string;
    type: "text" | "number" | "boolean" | "select";
    options?: string[];
    unit?: string;
  }
>;

export const segments = pgTable(
  "segments",
  {
    id: id(),
    slug: varchar("slug", { length: 80 }).notNull(),
    name: text("name").notNull(),
    description: text("description"),
    isRegulated: boolean("is_regulated").notNull().default(false),
    ...timestamps,
  },
  (t) => [uniqueIndex("segments_slug_uq").on(t.slug)],
).enableRLS();

export const categories = pgTable(
  "categories",
  {
    id: id(),
    segmentId: uuid("segment_id")
      .notNull()
      .references(() => segments.id, { onDelete: "restrict" }),
    parentId: uuid("parent_id").references((): AnyPgColumn => categories.id, {
      onDelete: "restrict",
    }),
    slug: varchar("slug", { length: 120 }).notNull(),
    name: text("name").notNull(),
    attributeSchema: jsonb("attribute_schema")
      .$type<AttributeSchema>()
      .notNull()
      .default({}),
    restrictionLevel: restrictionLevel("restriction_level")
      .notNull()
      .default("NONE"),
    requiredBuyerDocTypes: documentType("required_buyer_doc_types")
      .array()
      .notNull()
      .default([]),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("categories_segment_slug_uq").on(t.segmentId, t.slug),
    index("categories_parent_idx").on(t.parentId),
  ],
).enableRLS();

export const canonicalProducts = pgTable(
  "canonical_products",
  {
    id: id(),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    brand: text("brand"),
    description: text("description"),
    gtinEan: varchar("gtin_ean", { length: 14 }),
    ncm: char("ncm", { length: 8 }),
    baseUnit: baseUnit("base_unit").notNull().default("UN"),
    attributes: jsonb("attributes")
      .$type<Record<string, string | number | boolean>>()
      .notNull()
      .default({}),
    // Venda restrita: product-level flag on top of the category restriction.
    restricted: boolean("restricted").notNull().default(false),
    requiredBuyerDocTypes: documentType("required_buyer_doc_types")
      .array()
      .notNull()
      .default([]),
    ...timestamps,
  },
  (t) => [
    index("canonical_products_category_idx").on(t.categoryId),
    index("canonical_products_gtin_ean_idx").on(t.gtinEan),
  ],
).enableRLS();

export const productAliases = pgTable(
  "product_aliases",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => canonicalProducts.id, { onDelete: "cascade" }),
    alias: text("alias").notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("product_aliases_product_alias_uq").on(t.productId, t.alias),
  ],
).enableRLS();

export const supplierOffers = pgTable(
  "supplier_offers",
  {
    id: id(),
    supplierOrganizationId: uuid("supplier_organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => canonicalProducts.id, { onDelete: "restrict" }),
    sku: varchar("sku", { length: 64 }),
    priceMode: priceMode("price_mode").notNull().default("ON_QUOTE"),
    referencePriceCents: integer("reference_price_cents"),
    packUnit: varchar("pack_unit", { length: 32 }).notNull().default("UN"),
    packQuantity: numeric("pack_quantity", { precision: 14, scale: 3 })
      .notNull()
      .default("1"),
    minOrderQuantity: integer("min_order_quantity").notNull().default(1),
    isActive: boolean("is_active").notNull().default(true),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("supplier_offers_supplier_product_pack_uq").on(
      t.supplierOrganizationId,
      t.productId,
      t.packUnit,
      t.packQuantity,
    ),
    index("supplier_offers_product_idx").on(t.productId),
  ],
).enableRLS();

export const supplierOfferPriceTiers = pgTable(
  "supplier_offer_price_tiers",
  {
    id: id(),
    offerId: uuid("offer_id")
      .notNull()
      .references(() => supplierOffers.id, { onDelete: "cascade" }),
    minQuantity: integer("min_quantity").notNull(),
    maxQuantity: integer("max_quantity"),
    unitPriceCents: integer("unit_price_cents").notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("supplier_offer_price_tiers_offer_min_uq").on(
      t.offerId,
      t.minQuantity,
    ),
  ],
).enableRLS();
