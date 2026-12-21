import { sql } from "drizzle-orm";
import {
  index,
  inet,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { organizations, users } from "./auth-orgs";
import { id } from "./columns";
import {
  auditOutcome,
  auditSource,
  notificationChannel,
  outboxStatus,
} from "./enums";

export const outboxEvents = pgTable(
  "outbox_events",
  {
    id: id(),
    type: varchar("type", { length: 120 }).notNull(),
    aggregateType: varchar("aggregate_type", { length: 60 }).notNull(),
    aggregateId: uuid("aggregate_id").notNull(),
    channel: notificationChannel("channel"),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    status: outboxStatus("status").notNull().default("PENDING"),
    attempts: integer("attempts").notNull().default(0),
    availableAt: timestamp("available_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("outbox_events_pending_idx").on(t.status, t.availableAt)],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: id(),
    schemaVersion: integer("schema_version").notNull().default(1),
    organizationId: uuid("organization_id").references(() => organizations.id, {
      onDelete: "set null",
    }),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    action: varchar("action", { length: 120 }).notNull(),
    entityType: varchar("entity_type", { length: 60 }).notNull(),
    entityId: uuid("entity_id"),
    correlationId: varchar("correlation_id", { length: 64 })
      .notNull()
      .default("legacy"),
    outcome: auditOutcome("outcome").notNull().default("SUCCESS"),
    source: auditSource("source").notNull().default("API"),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    ip: inet("ip"),
    retainUntil: timestamp("retain_until", { withTimezone: true })
      .notNull()
      .default(sql`now() + interval '365 days'`),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("audit_logs_org_created_idx").on(t.organizationId, t.createdAt),
    index("audit_logs_entity_idx").on(t.entityType, t.entityId),
    index("audit_logs_correlation_idx").on(t.correlationId),
    index("audit_logs_retain_until_idx").on(t.retainUntil),
  ],
);
