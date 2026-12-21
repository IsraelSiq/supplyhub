import {
  boolean,
  char,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { organizations } from "./auth-orgs";
import { canonicalProducts, supplierOffers } from "./catalog";
import { id } from "./columns";
import {
  baseUnit,
  freightType,
  priceSnapshotSource,
  priceSnapshotVisibility,
} from "./enums";
import { purchaseOrderItems, purchaseOrders } from "./orders";
import { quoteItems, quotes } from "./quotes";

export const productPriceSnapshots = pgTable(
  "product_price_snapshots",
  {
    id: id(),
    productId: uuid("product_id")
      .notNull()
      .references(() => canonicalProducts.id, { onDelete: "cascade" }),
    ownerOrganizationId: uuid("owner_organization_id").references(
      () => organizations.id,
      { onDelete: "cascade" },
    ),
    supplierOrganizationId: uuid("supplier_organization_id").references(
      () => organizations.id,
      { onDelete: "set null" },
    ),
    source: priceSnapshotSource("source").notNull(),
    visibility: priceSnapshotVisibility("visibility").notNull(),
    offerId: uuid("offer_id").references(() => supplierOffers.id, {
      onDelete: "set null",
    }),
    quoteId: uuid("quote_id").references(() => quotes.id, {
      onDelete: "set null",
    }),
    quoteItemId: uuid("quote_item_id").references(() => quoteItems.id, {
      onDelete: "set null",
    }),
    purchaseOrderId: uuid("purchase_order_id").references(
      () => purchaseOrders.id,
      { onDelete: "set null" },
    ),
    purchaseOrderItemId: uuid("purchase_order_item_id").references(
      () => purchaseOrderItems.id,
      { onDelete: "set null" },
    ),
    currency: char("currency", { length: 3 }).notNull().default("BRL"),
    unitPriceCents: integer("unit_price_cents").notNull(),
    normalizedUnitPriceCents: numeric("normalized_unit_price_cents", {
      precision: 16,
      scale: 4,
    }).notNull(),
    baseUnit: baseUnit("base_unit").notNull(),
    packUnit: varchar("pack_unit", { length: 32 }).notNull().default("UN"),
    packQuantity: numeric("pack_quantity", { precision: 14, scale: 3 })
      .notNull()
      .default("1"),
    quantity: numeric("quantity", { precision: 14, scale: 3 })
      .notNull()
      .default("1"),
    freightType: freightType("freight_type"),
    freightCents: integer("freight_cents"),
    taxesIncluded: boolean("taxes_included"),
    unavailableComponents: text("unavailable_components")
      .array()
      .notNull()
      .default([]),
    observedAt: timestamp("observed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    validUntil: timestamp("valid_until", { withTimezone: true }),
    retainUntil: timestamp("retain_until", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("product_price_snapshots_product_observed_idx").on(
      t.productId,
      t.observedAt,
    ),
    index("product_price_snapshots_owner_product_observed_idx").on(
      t.ownerOrganizationId,
      t.productId,
      t.observedAt,
    ),
    index("product_price_snapshots_supplier_observed_idx").on(
      t.supplierOrganizationId,
      t.observedAt,
    ),
    index("product_price_snapshots_retain_until_idx").on(t.retainUntil),
  ],
).enableRLS();
