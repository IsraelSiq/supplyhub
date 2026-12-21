import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  index,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { organizations, users } from "./auth-orgs";
import { id, timestamps } from "./columns";
import {
  aiConfidenceBand,
  aiReviewStatus,
  aiSuggestionDomain,
  aiSuggestionEventType,
  aiSuggestionOrigin,
} from "./enums";

export const aiSuggestions = pgTable(
  "ai_suggestions",
  {
    id: id(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    requestedByUserId: uuid("requested_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    targetDomain: aiSuggestionDomain("target_domain").notNull(),
    targetEntityType: varchar("target_entity_type", { length: 60 }).notNull(),
    targetEntityId: uuid("target_entity_id"),
    origin: aiSuggestionOrigin("origin").notNull().default("AI_GENERATED"),
    provider: varchar("provider", { length: 80 }).notNull(),
    modelName: varchar("model_name", { length: 120 }).notNull(),
    modelVersion: varchar("model_version", { length: 80 }).notNull(),
    confidenceScore: numeric("confidence_score", { precision: 4, scale: 3 }),
    confidenceBand: aiConfidenceBand("confidence_band").notNull(),
    reviewStatus: aiReviewStatus("review_status").notNull(),
    requiresCommercialConfirmation: boolean("requires_commercial_confirmation")
      .notNull()
      .default(false),
    inputHash: char("input_hash", { length: 64 }).notNull(),
    minimizedFields: jsonb("minimized_fields")
      .$type<string[]>()
      .notNull()
      .default([]),
    strippedFields: jsonb("stripped_fields")
      .$type<string[]>()
      .notNull()
      .default([]),
    suggestedPayload: jsonb("suggested_payload")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    rationale: text("rationale"),
    groundedSources: jsonb("grounded_sources")
      .$type<string[]>()
      .notNull()
      .default([]),
    failureCode: varchar("failure_code", { length: 80 }),
    failureMessage: text("failure_message"),
    reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewNotes: text("review_notes"),
    appliedByUserId: uuid("applied_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    appliedAt: timestamp("applied_at", { withTimezone: true }),
    appliedSnapshot: jsonb("applied_snapshot").$type<Record<string, unknown>>(),
    retainUntil: timestamp("retain_until", { withTimezone: true }).notNull(),
    generatedAt: timestamp("generated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    ...timestamps,
  },
  (t) => [
    index("ai_suggestions_org_status_idx").on(
      t.organizationId,
      t.reviewStatus,
      t.createdAt,
    ),
    index("ai_suggestions_org_entity_idx").on(
      t.organizationId,
      t.targetEntityType,
      t.targetEntityId,
    ),
    index("ai_suggestions_retain_until_idx").on(t.retainUntil),
    check(
      "ai_suggestions_confidence_range",
      sql`${t.confidenceScore} is null or (${t.confidenceScore} >= 0 and ${t.confidenceScore} <= 1)`,
    ),
    check(
      "ai_suggestions_review_requires_timestamp",
      sql`${t.reviewStatus} not in ('APPROVED', 'REJECTED') or ${t.reviewedAt} is not null`,
    ),
    check(
      "ai_suggestions_applied_requires_review",
      sql`${t.reviewStatus} <> 'APPLIED' or (${t.reviewedAt} is not null and ${t.appliedAt} is not null)`,
    ),
  ],
).enableRLS();

export const aiSuggestionEvents = pgTable(
  "ai_suggestion_events",
  {
    id: id(),
    suggestionId: uuid("suggestion_id")
      .notNull()
      .references(() => aiSuggestions.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    eventType: aiSuggestionEventType("event_type").notNull(),
    fromStatus: aiReviewStatus("from_status"),
    toStatus: aiReviewStatus("to_status").notNull(),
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
    index("ai_suggestion_events_suggestion_created_idx").on(
      t.suggestionId,
      t.createdAt,
    ),
    index("ai_suggestion_events_org_idx").on(t.organizationId),
  ],
).enableRLS();
