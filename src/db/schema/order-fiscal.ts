import { sql } from "drizzle-orm";
import {
  check,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { organizations, users } from "./auth-orgs";
import { id } from "./columns";
import { purchaseOrders } from "./orders";
import { privateStorageObjects } from "./storage";

export type FiscalFields = {
  reference: string;
  total: string;
  items: {
    line: string;
    description: string;
    unit: string;
    quantity: string;
    unitPrice: string;
    total: string;
  }[];
};

export type FiscalComparisonRow = {
  item: string;
  field: "quantity" | "unitPrice" | "total" | "unmatchedLine";
  order: string | null;
  receipt: string | null;
  fiscal: string | null;
  different: boolean;
};

export const purchaseOrderFiscalDocuments = pgTable(
  "purchase_order_fiscal_documents",
  {
    id: id(),
    purchaseOrderId: uuid("purchase_order_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "restrict" }),
    objectId: uuid("object_id")
      .notNull()
      .unique()
      .references(() => privateStorageObjects.id),
    reference: varchar("reference", { length: 64 }).notNull(),
    source: varchar("source", {
      length: 12,
      enum: ["NFE_XML", "ATTACHMENT"],
    }).notNull(),
    uploadedByOrganizationId: uuid("uploaded_by_organization_id")
      .notNull()
      .references(() => organizations.id),
    uploadedByUserId: uuid("uploaded_by_user_id")
      .notNull()
      .references(() => users.id),
    fields: jsonb("fields").$type<FiscalFields>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("purchase_order_fiscal_documents_reference_uq").on(
      t.purchaseOrderId,
      t.reference,
    ),
    check(
      "purchase_order_fiscal_documents_source_ck",
      sql`${t.source} in ('NFE_XML', 'ATTACHMENT')`,
    ),
  ],
).enableRLS();

export const purchaseOrderFiscalDecisions = pgTable(
  "purchase_order_fiscal_decisions",
  {
    id: id(),
    purchaseOrderId: uuid("purchase_order_id")
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: "restrict" }),
    actorOrganizationId: uuid("actor_organization_id")
      .notNull()
      .references(() => organizations.id),
    actorUserId: uuid("actor_user_id")
      .notNull()
      .references(() => users.id),
    revision: varchar("revision", { length: 64 }).notNull(),
    decision: varchar("decision", {
      length: 12,
      enum: ["CONFIRMED", "DIVERGENT", "RESOLVED"],
    }).notNull(),
    reason: text("reason").notNull(),
    comparison: jsonb("comparison").$type<FiscalComparisonRow[]>().notNull(),
    documentIds: jsonb("document_ids").$type<string[]>().notNull(),
    receiptIds: jsonb("receipt_ids").$type<string[]>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("purchase_order_fiscal_decisions_order_idx").on(
      t.purchaseOrderId,
      t.createdAt,
      t.id,
    ),
    check(
      "purchase_order_fiscal_decisions_decision_ck",
      sql`${t.decision} in ('CONFIRMED', 'DIVERGENT', 'RESOLVED')`,
    ),
    check(
      "purchase_order_fiscal_decisions_reason_ck",
      sql`length(btrim(${t.reason})) between 3 and 2000`,
    ),
  ],
).enableRLS();
