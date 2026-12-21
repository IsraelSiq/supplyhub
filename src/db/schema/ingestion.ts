import {
  boolean,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { organizations, users } from "./auth-orgs";
import { canonicalProducts, supplierOffers } from "./catalog";
import { id, timestamps } from "./columns";
import {
  ingestionItemStatus,
  ingestionJobStage,
  ingestionJobStatus,
  ingestionSourceType,
} from "./enums";
import { privateStorageObjects } from "./storage";

export type IngestionStageEntry = {
  stage: string;
  enteredAt: string;
};

export const catalogImportMappings = pgTable(
  "catalog_import_mappings",
  {
    id: id(),
    supplierOrganizationId: uuid("supplier_organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 120 }).notNull(),
    sourceType: ingestionSourceType("source_type").notNull().default("XLSX"),
    sheetName: varchar("sheet_name", { length: 120 }),
    columnMap: jsonb("column_map")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    isDefault: boolean("is_default").notNull().default(false),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    updatedByUserId: uuid("updated_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("catalog_import_mappings_org_name_uq").on(
      t.supplierOrganizationId,
      t.name,
    ),
    index("catalog_import_mappings_org_source_idx").on(
      t.supplierOrganizationId,
      t.sourceType,
    ),
  ],
).enableRLS();

export const ingestionJobs = pgTable(
  "ingestion_jobs",
  {
    id: id(),
    supplierOrganizationId: uuid("supplier_organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    sourceType: ingestionSourceType("source_type").notNull(),
    sourceFilename: varchar("source_filename", { length: 255 }).notNull(),
    sourceSha256: varchar("source_sha256", { length: 64 }).notNull(),
    storageObjectId: uuid("storage_object_id").references(
      () => privateStorageObjects.id,
      { onDelete: "set null" },
    ),
    sheetName: varchar("sheet_name", { length: 120 }),
    mappingId: uuid("mapping_id").references(() => catalogImportMappings.id, {
      onDelete: "set null",
    }),
    columnMap: jsonb("column_map")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    idempotencyKey: varchar("idempotency_key", { length: 256 }).notNull(),
    correlationId: varchar("correlation_id", { length: 64 })
      .notNull()
      .default("legacy"),
    parentJobId: uuid("parent_job_id"),
    reprocessCount: integer("reprocess_count").notNull().default(0),
    status: ingestionJobStatus("status").notNull().default("QUEUED"),
    stage: ingestionJobStage("stage").notNull().default("COLLECTING"),
    stageHistory: jsonb("stage_history")
      .$type<IngestionStageEntry[]>()
      .notNull()
      .default([]),
    totalRows: integer("total_rows").notNull().default(0),
    processedRows: integer("processed_rows").notNull().default(0),
    validRows: integer("valid_rows").notNull().default(0),
    publishedRows: integer("published_rows").notNull().default(0),
    createdProducts: integer("created_products").notNull().default(0),
    upsertedOffers: integer("upserted_offers").notNull().default(0),
    duplicateRows: integer("duplicate_rows").notNull().default(0),
    errorRows: integer("error_rows").notNull().default(0),
    errorSummary: text("error_summary"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      columns: [t.parentJobId],
      foreignColumns: [t.id],
      name: "ingestion_jobs_parent_job_fk",
    }).onDelete("set null"),
    uniqueIndex("ingestion_jobs_org_idempotency_uq").on(
      t.supplierOrganizationId,
      t.idempotencyKey,
    ),
    index("ingestion_jobs_org_created_idx").on(
      t.supplierOrganizationId,
      t.createdAt,
    ),
    index("ingestion_jobs_status_created_idx").on(t.status, t.createdAt),
  ],
).enableRLS();

export const ingestionJobItems = pgTable(
  "ingestion_job_items",
  {
    id: id(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => ingestionJobs.id, { onDelete: "cascade" }),
    supplierOrganizationId: uuid("supplier_organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    rowNumber: integer("row_number").notNull(),
    dedupeKey: varchar("dedupe_key", { length: 256 }),
    status: ingestionItemStatus("status").notNull().default("PENDING"),
    action: varchar("action", { length: 32 }).notNull().default("none"),
    sku: varchar("sku", { length: 120 }),
    productName: text("product_name"),
    categorySlug: varchar("category_slug", { length: 120 }),
    canonicalProductId: uuid("canonical_product_id").references(
      () => canonicalProducts.id,
      { onDelete: "set null" },
    ),
    offerId: uuid("offer_id").references(() => supplierOffers.id, {
      onDelete: "set null",
    }),
    rawData: jsonb("raw_data")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    errors: jsonb("errors").$type<string[]>().notNull().default([]),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("ingestion_job_items_job_row_uq").on(t.jobId, t.rowNumber),
    index("ingestion_job_items_job_status_idx").on(t.jobId, t.status),
    index("ingestion_job_items_org_job_idx").on(
      t.supplierOrganizationId,
      t.jobId,
    ),
  ],
).enableRLS();
