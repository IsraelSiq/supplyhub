import {
  date,
  index,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { organizations, users } from "./auth-orgs";
import { id, timestamps } from "./columns";
import {
  documentStatus,
  documentType,
  lgpdRequestScope,
  lgpdRequestStatus,
  lgpdRequestType,
} from "./enums";
import { privateStorageObjects } from "./storage";

// Phase 1 only models the table; upload and verification ship in Phase 2.
export const organizationDocuments = pgTable(
  "organization_documents",
  {
    id: id(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    type: documentType("type").notNull(),
    number: text("number"),
    fileKey: text("file_key"),
    status: documentStatus("status").notNull().default("PENDING"),
    validUntil: date("valid_until"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    verifiedByUserId: uuid("verified_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    ...timestamps,
  },
  (t) => [index("organization_documents_org_idx").on(t.organizationId, t.type)],
).enableRLS();

export const lgpdRequests = pgTable(
  "lgpd_requests",
  {
    id: id(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "restrict" }),
    requesterUserId: uuid("requester_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    subjectUserId: uuid("subject_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    type: lgpdRequestType("type").notNull(),
    scope: lgpdRequestScope("scope").notNull().default("USER"),
    status: lgpdRequestStatus("status").notNull().default("OPEN"),
    reason: text("reason"),
    resolutionNote: text("resolution_note"),
    dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
    exportObjectId: uuid("export_object_id").references(
      () => privateStorageObjects.id,
      { onDelete: "set null" },
    ),
    exportExpiresAt: timestamp("export_expires_at", { withTimezone: true }),
    handledByUserId: uuid("handled_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("lgpd_requests_org_status_idx").on(
      t.organizationId,
      t.status,
      t.createdAt,
    ),
    index("lgpd_requests_requester_idx").on(t.requesterUserId, t.createdAt),
    index("lgpd_requests_due_idx").on(t.status, t.dueAt),
  ],
).enableRLS();
