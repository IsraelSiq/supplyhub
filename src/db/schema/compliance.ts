import { sql } from "drizzle-orm";
import {
  date,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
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
    storageObjectId: uuid("storage_object_id"),
    reviewReason: text("review_reason"),
    replacesDocumentId: uuid("replaces_document_id"),
    supersededAt: timestamp("superseded_at", { withTimezone: true }),
    retainUntil: timestamp("retain_until", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: "organization_documents_storage_object_fk",
      columns: [t.storageObjectId],
      foreignColumns: [privateStorageObjects.id],
    }).onDelete("set null"),
    foreignKey({
      name: "organization_documents_replaces_document_fk",
      columns: [t.replacesDocumentId],
      foreignColumns: [t.id],
    }).onDelete("set null"),
    index("organization_documents_org_idx").on(t.organizationId, t.type),
    uniqueIndex("organization_documents_current_supplier_type_uq")
      .on(t.organizationId, t.type)
      .where(sql`${t.supersededAt} is null and ${t.retainUntil} is not null`),
    index("organization_documents_supplier_expiry_idx")
      .on(t.validUntil)
      .where(
        sql`${t.supersededAt} is null and ${t.storageObjectId} is not null`,
      ),
  ],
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
