import {
  bigint,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { organizations } from "./auth-orgs";
import { id, timestamps } from "./columns";
import { purchaseOrderStatus } from "./enums";
import { quoteItems, quotes } from "./quotes";
import { rfqItems, rfqs } from "./rfq";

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
