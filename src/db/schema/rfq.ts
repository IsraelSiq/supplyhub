import {
  char,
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
import { organizations, users } from "./auth-orgs";
import { canonicalProducts } from "./catalog";
import { id, timestamps } from "./columns";
import {
  baseUnit,
  notificationChannel,
  rfqInviteStatus,
  rfqMode,
  rfqStatus,
} from "./enums";

export const rfqs = pgTable(
  "rfqs",
  {
    id: id(),
    buyerOrganizationId: uuid("buyer_organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    title: text("title"),
    mode: rfqMode("mode").notNull().default("TARGETED"),
    status: rfqStatus("status").notNull().default("DRAFT"),
    maxSuppliers: integer("max_suppliers").notNull().default(15),
    deliveryCep: char("delivery_cep", { length: 8 }).notNull(),
    deliveryState: char("delivery_state", { length: 2 }),
    deliveryCity: text("delivery_city"),
    deadlineAt: timestamp("deadline_at", { withTimezone: true }),
    notes: text("notes"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("rfqs_buyer_status_idx").on(t.buyerOrganizationId, t.status)],
).enableRLS();

export const rfqItems = pgTable(
  "rfq_items",
  {
    id: id(),
    rfqId: uuid("rfq_id")
      .notNull()
      .references(() => rfqs.id, { onDelete: "cascade" }),
    // Null productId means a free-text item outside the catalog.
    productId: uuid("product_id").references(() => canonicalProducts.id, {
      onDelete: "set null",
    }),
    description: text("description").notNull(),
    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
    unit: baseUnit("unit").notNull().default("UN"),
    notes: text("notes"),
    position: integer("position").notNull().default(0),
    ...timestamps,
  },
  (t) => [index("rfq_items_rfq_idx").on(t.rfqId)],
).enableRLS();

export const rfqInvites = pgTable(
  "rfq_invites",
  {
    id: id(),
    rfqId: uuid("rfq_id")
      .notNull()
      .references(() => rfqs.id, { onDelete: "cascade" }),
    supplierOrganizationId: uuid("supplier_organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    status: rfqInviteStatus("status").notNull().default("PENDING"),
    // SHA-256 hex of the opaque magic-link token; the raw token is never stored.
    magicTokenHash: varchar("magic_token_hash", { length: 64 }),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    notifiedVia: notificationChannel("notified_via")
      .array()
      .notNull()
      .default([]),
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    viewedAt: timestamp("viewed_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("rfq_invites_rfq_supplier_uq").on(
      t.rfqId,
      t.supplierOrganizationId,
    ),
    uniqueIndex("rfq_invites_magic_token_hash_uq").on(t.magicTokenHash),
    index("rfq_invites_supplier_idx").on(t.supplierOrganizationId, t.status),
  ],
).enableRLS();
