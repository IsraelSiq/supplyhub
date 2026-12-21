import { sql } from "drizzle-orm";
import {
  char,
  check,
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
} from "drizzle-orm/pg-core";
import { organizations, users } from "./auth-orgs";
import { canonicalProducts } from "./catalog";
import { id, timestamps } from "./columns";
import {
  baseUnit,
  purchaseRequisitionEventType,
  purchaseRequisitionStatus,
  purchaseRequisitionUrgency,
} from "./enums";
import { rfqs } from "./rfq";

export const purchaseRequisitions = pgTable(
  "purchase_requisitions",
  {
    id: id(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    requesterUserId: uuid("requester_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    justification: text("justification").notNull(),
    costCenter: varchar("cost_center", { length: 120 }),
    urgency: purchaseRequisitionUrgency("urgency").notNull().default("NORMAL"),
    status: purchaseRequisitionStatus("status").notNull().default("DRAFT"),
    deliveryCep: char("delivery_cep", { length: 8 }),
    deliveryState: char("delivery_state", { length: 2 }),
    deliveryCity: text("delivery_city"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    decidedByUserId: uuid("decided_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionReason: text("decision_reason"),
    convertedRfqId: uuid("converted_rfq_id").references(() => rfqs.id, {
      onDelete: "set null",
    }),
    convertedAt: timestamp("converted_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("purchase_requisitions_org_status_idx").on(
      t.organizationId,
      t.status,
      t.createdAt,
    ),
    index("purchase_requisitions_org_requester_idx").on(
      t.organizationId,
      t.requesterUserId,
    ),
    uniqueIndex("purchase_requisitions_converted_rfq_uq").on(t.convertedRfqId),
  ],
).enableRLS();

export const purchaseRequisitionItems = pgTable(
  "purchase_requisition_items",
  {
    id: id(),
    requisitionId: uuid("requisition_id")
      .notNull()
      .references(() => purchaseRequisitions.id, { onDelete: "cascade" }),
    // Null productId means a free-text item outside the canonical catalog.
    productId: uuid("product_id").references(() => canonicalProducts.id, {
      onDelete: "set null",
    }),
    description: text("description").notNull(),
    specifications: text("specifications"),
    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
    unit: baseUnit("unit").notNull().default("UN"),
    position: integer("position").notNull().default(0),
    ...timestamps,
  },
  (t) => [
    index("purchase_requisition_items_req_idx").on(t.requisitionId),
    check("purchase_requisition_items_qty_positive", sql`${t.quantity} > 0`),
  ],
).enableRLS();

export const purchaseRequisitionEvents = pgTable(
  "purchase_requisition_events",
  {
    id: id(),
    requisitionId: uuid("requisition_id")
      .notNull()
      .references(() => purchaseRequisitions.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    eventType: purchaseRequisitionEventType("event_type").notNull(),
    fromStatus: purchaseRequisitionStatus("from_status"),
    toStatus: purchaseRequisitionStatus("to_status").notNull(),
    reason: text("reason"),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("purchase_requisition_events_req_created_idx").on(
      t.requisitionId,
      t.createdAt,
    ),
    index("purchase_requisition_events_org_idx").on(t.organizationId),
  ],
).enableRLS();
