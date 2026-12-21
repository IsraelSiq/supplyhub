import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { organizations, users } from "./auth-orgs";
import { id, timestamps } from "./columns";
import {
  purchaseOrderAttachmentKind,
  purchaseOrderDivergenceReason,
  purchaseOrderDivergenceStatus,
  purchaseOrderStatus,
} from "./enums";
import { quoteItems, quotes } from "./quotes";
import { rfqItems, rfqs } from "./rfq";
import { privateStorageObjects } from "./storage";

// One RFQ produces one purchase order per winning supplier (split).
export const purchaseOrders = pgTable(
  "purchase_orders",
  {
    id: id(),
    rfqId: uuid("rfq_id")
      .notNull()
      .references(() => rfqs.id, { onDelete: "restrict" }),
    quoteId: uuid("quote_id")
      .notNull()
      .references(() => quotes.id, { onDelete: "restrict" }),
    buyerOrganizationId: uuid("buyer_organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    supplierOrganizationId: uuid("supplier_organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    status: purchaseOrderStatus("status")
      .notNull()
      .default("PENDING_CONFIRMATION"),
    // Immutable snapshot of freight, payment and delivery terms at closing time.
    termsSnapshot: jsonb("terms_snapshot")
      .$type<Record<string, unknown>>()
      .notNull(),
    subtotalCents: bigint("subtotal_cents", { mode: "number" }).notNull(),
    freightCents: bigint("freight_cents", { mode: "number" })
      .notNull()
      .default(0),
    totalCents: bigint("total_cents", { mode: "number" }).notNull(),
    invoiceFileKey: text("invoice_file_key"),
    boletoFileKey: text("boleto_file_key"),
    ...timestamps,
  },
  (t) => [
    index("purchase_orders_buyer_idx").on(t.buyerOrganizationId, t.status),
    index("purchase_orders_supplier_idx").on(
      t.supplierOrganizationId,
      t.status,
    ),
    index("purchase_orders_rfq_idx").on(t.rfqId),
  ],
).enableRLS();

export const purchaseOrderItems = pgTable(
  "purchase_order_items",
  {
    id: id(),
    purchaseOrderId: uuid("purchase_order_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "cascade" }),
    rfqItemId: uuid("rfq_item_id").references(() => rfqItems.id, {
      onDelete: "set null",
    }),
    quoteItemId: uuid("quote_item_id").references(() => quoteItems.id, {
      onDelete: "set null",
    }),
    descriptionSnapshot: text("description_snapshot").notNull(),
    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
    packUnit: varchar("pack_unit", { length: 32 }).notNull(),
    packQuantity: numeric("pack_quantity", {
      precision: 14,
      scale: 3,
    }).notNull(),
    unitPriceCents: integer("unit_price_cents").notNull(),
    totalCents: bigint("total_cents", { mode: "number" }).notNull(),
    ...timestamps,
  },
  (t) => [index("purchase_order_items_po_idx").on(t.purchaseOrderId)],
).enableRLS();

export const purchaseOrderEvents = pgTable(
  "purchase_order_events",
  {
    id: id(),
    purchaseOrderId: uuid("purchase_order_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "restrict" }),
    actorOrganizationId: uuid("actor_organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    actorUserId: uuid("actor_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    fromStatus: purchaseOrderStatus("from_status"),
    toStatus: purchaseOrderStatus("to_status").notNull(),
    reason: text("reason"),
    idempotencyKey: varchar("idempotency_key", { length: 128 }),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("purchase_order_events_scope_uq").on(t.purchaseOrderId, t.id),
    uniqueIndex("purchase_order_events_idempotency_uq").on(
      t.purchaseOrderId,
      t.idempotencyKey,
    ),
    index("purchase_order_events_po_created_idx").on(
      t.purchaseOrderId,
      t.createdAt,
      t.id,
    ),
  ],
).enableRLS();

export const purchaseOrderReceipts = pgTable(
  "purchase_order_receipts",
  {
    id: id(),
    purchaseOrderId: uuid("purchase_order_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "restrict" }),
    buyerOrganizationId: uuid("buyer_organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    recordedByUserId: uuid("recorded_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
    location: varchar("location", { length: 200 }).notNull(),
    notes: text("notes"),
    idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
    correctsReceiptId: uuid("corrects_receipt_id"),
    correctionReason: text("correction_reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("purchase_order_receipts_idempotency_uq").on(
      t.purchaseOrderId,
      t.idempotencyKey,
    ),
    unique("purchase_order_receipts_scope_uq").on(t.purchaseOrderId, t.id),
    unique("purchase_order_receipts_corrects_uq").on(t.correctsReceiptId),
    foreignKey({
      name: "purchase_order_receipts_corrects_scope_fk",
      columns: [t.purchaseOrderId, t.correctsReceiptId],
      foreignColumns: [t.purchaseOrderId, t.id],
    }),
    index("purchase_order_receipts_po_created_idx").on(
      t.purchaseOrderId,
      t.createdAt,
      t.id,
    ),
    check(
      "purchase_order_receipts_correction_shape",
      sql`(
        (${t.correctsReceiptId} IS NULL AND ${t.correctionReason} IS NULL)
        OR (${t.correctsReceiptId} IS NOT NULL AND ${t.correctionReason} IS NOT NULL AND length(btrim(${t.correctionReason})) >= 3)
      )`,
    ),
  ],
).enableRLS();

export const purchaseOrderReceiptItems = pgTable(
  "purchase_order_receipt_items",
  {
    id: id(),
    receiptId: uuid("receipt_id")
      .notNull()
      .references(() => purchaseOrderReceipts.id, { onDelete: "restrict" }),
    purchaseOrderItemId: uuid("purchase_order_item_id")
      .notNull()
      .references(() => purchaseOrderItems.id, { onDelete: "restrict" }),
    acceptedQuantity: numeric("accepted_quantity", {
      precision: 14,
      scale: 3,
    })
      .notNull()
      .default("0"),
    rejectedQuantity: numeric("rejected_quantity", {
      precision: 14,
      scale: 3,
    })
      .notNull()
      .default("0"),
    rejectionReason: purchaseOrderDivergenceReason("rejection_reason"),
    excessJustification: text("excess_justification"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("purchase_order_receipt_items_uq").on(
      t.receiptId,
      t.purchaseOrderItemId,
    ),
    index("purchase_order_receipt_items_po_item_idx").on(t.purchaseOrderItemId),
    check(
      "purchase_order_receipt_items_qty_valid",
      sql`(${t.acceptedQuantity} >= 0 AND ${t.rejectedQuantity} >= 0 AND (${t.rejectedQuantity} = 0 OR ${t.rejectionReason} IS NOT NULL))`,
    ),
  ],
).enableRLS();

export const purchaseOrderAttachments = pgTable(
  "purchase_order_attachments",
  {
    objectId: uuid("object_id")
      .primaryKey()
      .references(() => privateStorageObjects.id, { onDelete: "no action" }),
    purchaseOrderId: uuid("purchase_order_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "restrict" }),
    uploadedByOrganizationId: uuid("uploaded_by_organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    uploadedByUserId: uuid("uploaded_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    kind: purchaseOrderAttachmentKind("kind").notNull().default("OTHER"),
    label: varchar("label", { length: 120 }),
    eventId: uuid("event_id"),
    receiptId: uuid("receipt_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("purchase_order_attachments_po_idx").on(
      t.purchaseOrderId,
      t.createdAt,
    ),
    foreignKey({
      name: "purchase_order_attachments_event_scope_fk",
      columns: [t.purchaseOrderId, t.eventId],
      foreignColumns: [
        purchaseOrderEvents.purchaseOrderId,
        purchaseOrderEvents.id,
      ],
    }),
    foreignKey({
      name: "purchase_order_attachments_receipt_scope_fk",
      columns: [t.purchaseOrderId, t.receiptId],
      foreignColumns: [
        purchaseOrderReceipts.purchaseOrderId,
        purchaseOrderReceipts.id,
      ],
    }),
  ],
).enableRLS();

export const purchaseOrderDivergences = pgTable(
  "purchase_order_divergences",
  {
    id: id(),
    purchaseOrderId: uuid("purchase_order_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "restrict" }),
    receiptId: uuid("receipt_id").references(() => purchaseOrderReceipts.id, {
      onDelete: "restrict",
    }),
    purchaseOrderItemId: uuid("purchase_order_item_id")
      .notNull()
      .references(() => purchaseOrderItems.id, { onDelete: "restrict" }),
    reportedByOrganizationId: uuid("reported_by_organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    reportedByUserId: uuid("reported_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    reason: purchaseOrderDivergenceReason("reason").notNull(),
    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
    description: text("description").notNull(),
    status: purchaseOrderDivergenceStatus("status").notNull().default("OPEN"),
    resolvedByUserId: uuid("resolved_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolutionNotes: text("resolution_notes"),
    ...timestamps,
  },
  (t) => [
    index("purchase_order_divergences_po_idx").on(
      t.purchaseOrderId,
      t.createdAt,
    ),
    index("purchase_order_divergences_item_idx").on(t.purchaseOrderItemId),
    check("purchase_order_divergences_qty_positive", sql`(${t.quantity} > 0)`),
  ],
).enableRLS();
