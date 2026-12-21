import {
  boolean,
  date,
  index,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { organizations } from "./auth-orgs";
import { id, timestamps } from "./columns";
import {
  freightType,
  itemAvailability,
  paymentMethod,
  quoteStatus,
} from "./enums";
import { rfqInvites, rfqItems, rfqs } from "./rfq";

export const quotes = pgTable(
  "quotes",
  {
    id: id(),
    rfqId: uuid("rfq_id")
      .notNull()
      .references(() => rfqs.id, { onDelete: "cascade" }),
    inviteId: uuid("invite_id")
      .notNull()
      .references(() => rfqInvites.id, { onDelete: "cascade" }),
    supplierOrganizationId: uuid("supplier_organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    status: quoteStatus("status").notNull().default("DRAFT"),
    freightType: freightType("freight_type").notNull().default("FOB"),
    freightCents: integer("freight_cents"),
    freeFreightAboveCents: integer("free_freight_above_cents"),
    deliveryDays: integer("delivery_days"),
    minOrderCents: integer("min_order_cents"),
    validUntil: date("valid_until"),
    notes: text("notes"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("quotes_invite_uq").on(t.inviteId),
    index("quotes_rfq_idx").on(t.rfqId),
    index("quotes_supplier_idx").on(t.supplierOrganizationId),
  ],
).enableRLS();

export const quoteItems = pgTable(
  "quote_items",
  {
    id: id(),
    quoteId: uuid("quote_id")
      .notNull()
      .references(() => quotes.id, { onDelete: "cascade" }),
    rfqItemId: uuid("rfq_item_id")
      .notNull()
      .references(() => rfqItems.id, { onDelete: "cascade" }),
    availability: itemAvailability("availability").notNull(),
    equivalentDescription: text("equivalent_description"),
    equivalentBrand: text("equivalent_brand"),
    packUnit: varchar("pack_unit", { length: 32 }).notNull().default("UN"),
    packQuantity: numeric("pack_quantity", { precision: 14, scale: 3 })
      .notNull()
      .default("1"),
    unitPriceCents: integer("unit_price_cents"),
    // Price per base unit (UN/ML/G/KG/M), kept with sub-cent precision for comparison.
    normalizedUnitPriceCents: numeric("normalized_unit_price_cents", {
      precision: 16,
      scale: 4,
    }),
    notes: text("notes"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("quote_items_quote_rfq_item_uq").on(t.quoteId, t.rfqItemId),
  ],
).enableRLS();

export const quoteItemDiscountTiers = pgTable(
  "quote_item_discount_tiers",
  {
    id: id(),
    quoteItemId: uuid("quote_item_id")
      .notNull()
      .references(() => quoteItems.id, { onDelete: "cascade" }),
    minQuantity: integer("min_quantity").notNull(),
    maxQuantity: integer("max_quantity"),
    unitPriceCents: integer("unit_price_cents").notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("quote_item_discount_tiers_item_min_uq").on(
      t.quoteItemId,
      t.minQuantity,
    ),
  ],
).enableRLS();

export const quotePaymentTerms = pgTable(
  "quote_payment_terms",
  {
    id: id(),
    quoteId: uuid("quote_id")
      .notNull()
      .references(() => quotes.id, { onDelete: "cascade" }),
    method: paymentMethod("method").notNull(),
    dueDays: integer("due_days").array().notNull().default([]),
    installments: integer("installments").notNull().default(1),
    discountBps: integer("discount_bps").notNull().default(0),
    requiresCreditAnalysis: boolean("requires_credit_analysis")
      .notNull()
      .default(false),
    notes: text("notes"),
    ...timestamps,
  },
  (t) => [index("quote_payment_terms_quote_idx").on(t.quoteId)],
).enableRLS();
