CREATE TYPE "public"."ingestion_item_status" AS ENUM('PENDING', 'VALID', 'PUBLISHED', 'DUPLICATE', 'SKIPPED', 'ERROR');--> statement-breakpoint
CREATE TYPE "public"."ingestion_job_stage" AS ENUM('COLLECTING', 'EXTRACTING', 'NORMALIZING', 'VALIDATING', 'DEDUPLICATING', 'ENRICHING', 'PUBLISHING', 'COMPLETED', 'FAILED');--> statement-breakpoint
CREATE TYPE "public"."ingestion_job_status" AS ENUM('QUEUED', 'RUNNING', 'COMPLETED', 'PARTIAL_FAILURE', 'FAILED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."ingestion_source_type" AS ENUM('CSV', 'XLSX');--> statement-breakpoint
ALTER TYPE "public"."offer_availability_source" ADD VALUE 'XLSX_IMPORT' BEFORE 'API';--> statement-breakpoint
CREATE TABLE "catalog_import_mappings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"supplier_organization_id" uuid NOT NULL,
	"name" varchar(120) NOT NULL,
	"source_type" "ingestion_source_type" DEFAULT 'XLSX' NOT NULL,
	"sheet_name" varchar(120),
	"column_map" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_by_user_id" uuid,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "catalog_import_mappings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ingestion_job_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"supplier_organization_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"dedupe_key" varchar(256),
	"status" "ingestion_item_status" DEFAULT 'PENDING' NOT NULL,
	"action" varchar(32) DEFAULT 'none' NOT NULL,
	"sku" varchar(120),
	"product_name" text,
	"category_slug" varchar(120),
	"canonical_product_id" uuid,
	"offer_id" uuid,
	"raw_data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"errors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ingestion_job_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ingestion_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"supplier_organization_id" uuid NOT NULL,
	"actor_user_id" uuid,
	"source_type" "ingestion_source_type" NOT NULL,
	"source_filename" varchar(255) NOT NULL,
	"source_sha256" varchar(64) NOT NULL,
	"storage_object_id" uuid,
	"sheet_name" varchar(120),
	"mapping_id" uuid,
	"column_map" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"idempotency_key" varchar(256) NOT NULL,
	"correlation_id" varchar(64) DEFAULT 'legacy' NOT NULL,
	"parent_job_id" uuid,
	"reprocess_count" integer DEFAULT 0 NOT NULL,
	"status" "ingestion_job_status" DEFAULT 'QUEUED' NOT NULL,
	"stage" "ingestion_job_stage" DEFAULT 'COLLECTING' NOT NULL,
	"stage_history" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"total_rows" integer DEFAULT 0 NOT NULL,
	"processed_rows" integer DEFAULT 0 NOT NULL,
	"valid_rows" integer DEFAULT 0 NOT NULL,
	"published_rows" integer DEFAULT 0 NOT NULL,
	"created_products" integer DEFAULT 0 NOT NULL,
	"upserted_offers" integer DEFAULT 0 NOT NULL,
	"duplicate_rows" integer DEFAULT 0 NOT NULL,
	"error_rows" integer DEFAULT 0 NOT NULL,
	"error_summary" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ingestion_jobs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "private_storage_objects" ALTER COLUMN "mime" SET DATA TYPE varchar(120);--> statement-breakpoint
ALTER TABLE "catalog_import_mappings" ADD CONSTRAINT "catalog_import_mappings_supplier_organization_id_organizations_id_fk" FOREIGN KEY ("supplier_organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_import_mappings" ADD CONSTRAINT "catalog_import_mappings_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_import_mappings" ADD CONSTRAINT "catalog_import_mappings_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_job_items" ADD CONSTRAINT "ingestion_job_items_job_id_ingestion_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."ingestion_jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_job_items" ADD CONSTRAINT "ingestion_job_items_supplier_organization_id_organizations_id_fk" FOREIGN KEY ("supplier_organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_job_items" ADD CONSTRAINT "ingestion_job_items_canonical_product_id_canonical_products_id_fk" FOREIGN KEY ("canonical_product_id") REFERENCES "public"."canonical_products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_job_items" ADD CONSTRAINT "ingestion_job_items_offer_id_supplier_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."supplier_offers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_jobs" ADD CONSTRAINT "ingestion_jobs_supplier_organization_id_organizations_id_fk" FOREIGN KEY ("supplier_organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_jobs" ADD CONSTRAINT "ingestion_jobs_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_jobs" ADD CONSTRAINT "ingestion_jobs_storage_object_id_private_storage_objects_id_fk" FOREIGN KEY ("storage_object_id") REFERENCES "public"."private_storage_objects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_jobs" ADD CONSTRAINT "ingestion_jobs_mapping_id_catalog_import_mappings_id_fk" FOREIGN KEY ("mapping_id") REFERENCES "public"."catalog_import_mappings"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_jobs" ADD CONSTRAINT "ingestion_jobs_parent_job_fk" FOREIGN KEY ("parent_job_id") REFERENCES "public"."ingestion_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "catalog_import_mappings_org_name_uq" ON "catalog_import_mappings" USING btree ("supplier_organization_id","name");--> statement-breakpoint
CREATE INDEX "catalog_import_mappings_org_source_idx" ON "catalog_import_mappings" USING btree ("supplier_organization_id","source_type");--> statement-breakpoint
CREATE UNIQUE INDEX "ingestion_job_items_job_row_uq" ON "ingestion_job_items" USING btree ("job_id","row_number");--> statement-breakpoint
CREATE INDEX "ingestion_job_items_job_status_idx" ON "ingestion_job_items" USING btree ("job_id","status");--> statement-breakpoint
CREATE INDEX "ingestion_job_items_org_job_idx" ON "ingestion_job_items" USING btree ("supplier_organization_id","job_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ingestion_jobs_org_idempotency_uq" ON "ingestion_jobs" USING btree ("supplier_organization_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "ingestion_jobs_org_created_idx" ON "ingestion_jobs" USING btree ("supplier_organization_id","created_at");--> statement-breakpoint
CREATE INDEX "ingestion_jobs_status_created_idx" ON "ingestion_jobs" USING btree ("status","created_at");--> statement-breakpoint
REVOKE ALL ON TABLE catalog_import_mappings, ingestion_jobs, ingestion_job_items FROM PUBLIC;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON catalog_import_mappings TO supplyhub_tenant;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON ingestion_jobs, ingestion_job_items TO supplyhub_tenant;--> statement-breakpoint
CREATE POLICY catalog_import_mappings_read ON catalog_import_mappings
  FOR SELECT TO supplyhub_tenant
  USING (supplyhub_auth.is_member(supplier_organization_id));--> statement-breakpoint
CREATE POLICY catalog_import_mappings_insert ON catalog_import_mappings
  FOR INSERT TO supplyhub_tenant
  WITH CHECK (
    supplyhub_auth.can_manage_supplier_catalog(supplier_organization_id)
    AND (created_by_user_id IS NULL OR created_by_user_id = supplyhub_auth.user_id())
    AND (updated_by_user_id IS NULL OR updated_by_user_id = supplyhub_auth.user_id())
  );--> statement-breakpoint
CREATE POLICY catalog_import_mappings_update ON catalog_import_mappings
  FOR UPDATE TO supplyhub_tenant
  USING (supplyhub_auth.can_manage_supplier_catalog(supplier_organization_id))
  WITH CHECK (
    supplyhub_auth.can_manage_supplier_catalog(supplier_organization_id)
    AND (updated_by_user_id IS NULL OR updated_by_user_id = supplyhub_auth.user_id())
  );--> statement-breakpoint
CREATE POLICY catalog_import_mappings_delete ON catalog_import_mappings
  FOR DELETE TO supplyhub_tenant
  USING (supplyhub_auth.can_manage_supplier_catalog(supplier_organization_id));--> statement-breakpoint
CREATE POLICY ingestion_jobs_read ON ingestion_jobs
  FOR SELECT TO supplyhub_tenant
  USING (supplyhub_auth.is_member(supplier_organization_id));--> statement-breakpoint
CREATE POLICY ingestion_jobs_insert ON ingestion_jobs
  FOR INSERT TO supplyhub_tenant
  WITH CHECK (
    supplyhub_auth.can_manage_supplier_catalog(supplier_organization_id)
    AND (actor_user_id IS NULL OR actor_user_id = supplyhub_auth.user_id())
    AND (
      parent_job_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.ingestion_jobs AS parent
        WHERE parent.id = ingestion_jobs.parent_job_id
          AND parent.supplier_organization_id = ingestion_jobs.supplier_organization_id
      )
    )
    AND (
      mapping_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.catalog_import_mappings AS mapping
        WHERE mapping.id = ingestion_jobs.mapping_id
          AND mapping.supplier_organization_id = ingestion_jobs.supplier_organization_id
      )
    )
  );--> statement-breakpoint
CREATE POLICY ingestion_jobs_update ON ingestion_jobs
  FOR UPDATE TO supplyhub_tenant
  USING (supplyhub_auth.can_manage_supplier_catalog(supplier_organization_id))
  WITH CHECK (supplyhub_auth.can_manage_supplier_catalog(supplier_organization_id));--> statement-breakpoint
CREATE POLICY ingestion_job_items_read ON ingestion_job_items
  FOR SELECT TO supplyhub_tenant
  USING (supplyhub_auth.is_member(supplier_organization_id));--> statement-breakpoint
CREATE POLICY ingestion_job_items_insert ON ingestion_job_items
  FOR INSERT TO supplyhub_tenant
  WITH CHECK (
    supplyhub_auth.can_manage_supplier_catalog(supplier_organization_id)
    AND EXISTS (
      SELECT 1 FROM public.ingestion_jobs AS job
      WHERE job.id = ingestion_job_items.job_id
        AND job.supplier_organization_id = ingestion_job_items.supplier_organization_id
    )
  );--> statement-breakpoint
CREATE POLICY ingestion_job_items_update ON ingestion_job_items
  FOR UPDATE TO supplyhub_tenant
  USING (supplyhub_auth.can_manage_supplier_catalog(supplier_organization_id))
  WITH CHECK (
    supplyhub_auth.can_manage_supplier_catalog(supplier_organization_id)
    AND EXISTS (
      SELECT 1 FROM public.ingestion_jobs AS job
      WHERE job.id = ingestion_job_items.job_id
        AND job.supplier_organization_id = ingestion_job_items.supplier_organization_id
    )
  );