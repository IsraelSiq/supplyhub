import {
  boolean,
  char,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import type { StorageMime } from "@/modules/storage/service";
import { organizations, users } from "./auth-orgs";
import { id, timestamps } from "./columns";
import {
  baseUnit,
  documentType,
  offerAvailabilitySource,
  offerAvailabilityStatus,
  priceMode,
  productMediaReviewStatus,
  productMediaScope,
  productMediaSourceType,
  restrictionLevel,
} from "./enums";
import { privateStorageObjects } from "./storage";

export type AttributeFieldDefinition = {
  label: string;
  type: "text" | "number" | "boolean" | "select";
  required?: boolean;
  options?: string[];
  unit?: string;
};

export type AttributeSchema = Record<string, AttributeFieldDefinition>;

export type AttributeSchemaIssue = {
  field: string;
  label: string;
  code: "REQUIRED" | "INVALID_TYPE" | "INVALID_OPTION";
  message: string;
};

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
    attributeSchemaIssues: jsonb("attribute_schema_issues")
      .$type<AttributeSchemaIssue[]>()
      .notNull()
      .default([]),
    attributeSchemaCheckedAt: timestamp("attribute_schema_checked_at", {
      withTimezone: true,
    }),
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
    availabilityStatus: offerAvailabilityStatus("availability_status")
      .notNull()
      .default("UNKNOWN"),
    availabilityQuantity: integer("availability_quantity"),
    availabilityUpdatedAt: timestamp("availability_updated_at", {
      withTimezone: true,
    }),
    availabilitySource: offerAvailabilitySource("availability_source")
      .notNull()
      .default("MANUAL"),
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
export const productMedia = pgTable(
  "product_media",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => canonicalProducts.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    scope: productMediaScope("scope").notNull().default("TENANT"),
    sourceType: productMediaSourceType("source_type").notNull(),
    storageObjectId: uuid("storage_object_id").references(
      () => privateStorageObjects.id,
      { onDelete: "set null" },
    ),
    externalUrl: text("external_url"),
    mime: varchar("mime", { length: 40 }).$type<StorageMime>().notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    altText: text("alt_text").notNull(),
    provenance: text("provenance").notNull(),
    license: text("license").notNull(),
    reviewStatus: productMediaReviewStatus("review_status")
      .notNull()
      .default("PENDING"),
    reviewNote: text("review_note"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("product_media_product_order_idx").on(
      t.productId,
      t.sortOrder,
      t.createdAt,
    ),
    index("product_media_org_review_idx").on(t.organizationId, t.reviewStatus),
    index("product_media_review_status_idx").on(t.reviewStatus, t.createdAt),
    uniqueIndex("product_media_storage_object_uq").on(t.storageObjectId),
  ],
).enableRLS();

export const supplierOfferAvailabilityHistory = pgTable(
  "supplier_offer_availability_history",
  {
    id: id(),
    offerId: uuid("offer_id")
      .notNull()
      .references(() => supplierOffers.id, { onDelete: "cascade" }),
    supplierOrganizationId: uuid("supplier_organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    previousStatus: offerAvailabilityStatus("previous_status"),
    status: offerAvailabilityStatus("status").notNull(),
    previousQuantity: integer("previous_quantity"),
    quantity: integer("quantity"),
    source: offerAvailabilitySource("source").notNull().default("MANUAL"),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("supplier_offer_availability_history_offer_created_idx").on(
      t.offerId,
      t.createdAt,
    ),
    index("supplier_offer_availability_history_org_created_idx").on(
      t.supplierOrganizationId,
      t.createdAt,
    ),
  ],
).enableRLS();
