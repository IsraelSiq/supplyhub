CREATE TYPE "public"."product_media_review_status" AS ENUM('PENDING', 'APPROVED', 'REJECTED', 'REMOVED');--> statement-breakpoint
CREATE TYPE "public"."product_media_scope" AS ENUM('GLOBAL', 'TENANT');--> statement-breakpoint
CREATE TYPE "public"."product_media_source_type" AS ENUM('UPLOAD', 'AUTHORIZED_URL');--> statement-breakpoint
CREATE TABLE "product_media" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"scope" "product_media_scope" DEFAULT 'TENANT' NOT NULL,
	"source_type" "product_media_source_type" NOT NULL,
	"storage_object_id" uuid,
	"external_url" text,
	"mime" varchar(40) NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"alt_text" text NOT NULL,
	"provenance" text NOT NULL,
	"license" text NOT NULL,
	"review_status" "product_media_review_status" DEFAULT 'PENDING' NOT NULL,
	"review_note" text,
	"created_by_user_id" uuid NOT NULL,
	"reviewed_by_user_id" uuid,
	"reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "product_media" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "product_media" ADD CONSTRAINT "product_media_product_id_canonical_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."canonical_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_media" ADD CONSTRAINT "product_media_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_media" ADD CONSTRAINT "product_media_storage_object_id_private_storage_objects_id_fk" FOREIGN KEY ("storage_object_id") REFERENCES "public"."private_storage_objects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_media" ADD CONSTRAINT "product_media_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_media" ADD CONSTRAINT "product_media_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "product_media_product_order_idx" ON "product_media" USING btree ("product_id","sort_order","created_at");--> statement-breakpoint
CREATE INDEX "product_media_org_review_idx" ON "product_media" USING btree ("organization_id","review_status");--> statement-breakpoint
CREATE INDEX "product_media_review_status_idx" ON "product_media" USING btree ("review_status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "product_media_storage_object_uq" ON "product_media" USING btree ("storage_object_id");--> statement-breakpoint
ALTER TABLE "product_media" ADD CONSTRAINT "product_media_sort_order_non_negative" CHECK ("sort_order" >= 0);--> statement-breakpoint
ALTER TABLE "product_media" ADD CONSTRAINT "product_media_source_consistency" CHECK ((("source_type" = 'UPLOAD' AND ("storage_object_id" IS NOT NULL OR "review_status" = 'REMOVED') AND "external_url" IS NULL) OR ("source_type" = 'AUTHORIZED_URL' AND "external_url" IS NOT NULL AND "storage_object_id" IS NULL)));--> statement-breakpoint
REVOKE ALL ON TABLE "product_media" FROM PUBLIC;--> statement-breakpoint
GRANT SELECT, DELETE ON TABLE "product_media" TO supplyhub_tenant;--> statement-breakpoint
GRANT INSERT (id, product_id, organization_id, storage_object_id, source_type, external_url, mime, sort_order, alt_text, provenance, license, created_by_user_id) ON TABLE "product_media" TO supplyhub_tenant;--> statement-breakpoint
GRANT UPDATE (sort_order, alt_text, provenance, license, updated_at) ON TABLE "product_media" TO supplyhub_tenant;--> statement-breakpoint
CREATE POLICY product_media_tenant_select ON "product_media" FOR SELECT TO supplyhub_tenant
  USING (
    supplyhub_auth.is_member(organization_id)
    OR (
      scope = 'GLOBAL'
      AND review_status = 'APPROVED'
      AND supplyhub_auth.is_member(supplyhub_auth.organization_id())
    )
  );--> statement-breakpoint
CREATE POLICY product_media_tenant_insert ON "product_media" FOR INSERT TO supplyhub_tenant
  WITH CHECK (
    scope = 'TENANT'
    AND review_status = 'PENDING'
    AND created_by_user_id = supplyhub_auth.user_id()
    AND supplyhub_auth.can_manage_supplier_catalog(organization_id)
  );--> statement-breakpoint
CREATE POLICY product_media_tenant_update ON "product_media" FOR UPDATE TO supplyhub_tenant
  USING (scope = 'TENANT' AND supplyhub_auth.can_manage_supplier_catalog(organization_id))
  WITH CHECK (scope = 'TENANT' AND supplyhub_auth.can_manage_supplier_catalog(organization_id));--> statement-breakpoint
CREATE POLICY product_media_tenant_delete ON "product_media" FOR DELETE TO supplyhub_tenant
  USING (scope = 'TENANT' AND supplyhub_auth.can_manage_supplier_catalog(organization_id));