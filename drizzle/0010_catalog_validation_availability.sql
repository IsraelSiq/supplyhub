CREATE TYPE "public"."offer_availability_source" AS ENUM('MANUAL', 'CSV_IMPORT', 'API');--> statement-breakpoint
CREATE TYPE "public"."offer_availability_status" AS ENUM('AVAILABLE', 'LIMITED', 'UNAVAILABLE', 'UNKNOWN');--> statement-breakpoint
CREATE TABLE "supplier_offer_availability_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"offer_id" uuid NOT NULL,
	"supplier_organization_id" uuid NOT NULL,
	"actor_user_id" uuid,
	"previous_status" "offer_availability_status",
	"status" "offer_availability_status" NOT NULL,
	"previous_quantity" integer,
	"quantity" integer,
	"source" "offer_availability_source" DEFAULT 'MANUAL' NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "supplier_offer_availability_history" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "canonical_products" ADD COLUMN "attribute_schema_issues" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "canonical_products" ADD COLUMN "attribute_schema_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "supplier_offers" ADD COLUMN "availability_status" "offer_availability_status" DEFAULT 'UNKNOWN' NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_offers" ADD COLUMN "availability_quantity" integer;--> statement-breakpoint
ALTER TABLE "supplier_offers" ADD COLUMN "availability_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "supplier_offers" ADD COLUMN "availability_source" "offer_availability_source" DEFAULT 'MANUAL' NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_offer_availability_history" ADD CONSTRAINT "supplier_offer_availability_history_offer_id_supplier_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."supplier_offers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_offer_availability_history" ADD CONSTRAINT "supplier_offer_availability_history_supplier_organization_id_organizations_id_fk" FOREIGN KEY ("supplier_organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_offer_availability_history" ADD CONSTRAINT "supplier_offer_availability_history_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "supplier_offer_availability_history_offer_created_idx" ON "supplier_offer_availability_history" USING btree ("offer_id","created_at");--> statement-breakpoint
CREATE INDEX "supplier_offer_availability_history_org_created_idx" ON "supplier_offer_availability_history" USING btree ("supplier_organization_id","created_at");--> statement-breakpoint
REVOKE ALL ON TABLE supplier_offer_availability_history FROM PUBLIC;--> statement-breakpoint
GRANT UPDATE (availability_status, availability_quantity, availability_updated_at, availability_source) ON supplier_offers TO supplyhub_tenant;--> statement-breakpoint
GRANT SELECT, INSERT ON supplier_offer_availability_history TO supplyhub_tenant;--> statement-breakpoint
CREATE POLICY supplier_offer_availability_history_read ON supplier_offer_availability_history
  FOR SELECT TO supplyhub_tenant
  USING (supplyhub_auth.is_member(supplier_organization_id));--> statement-breakpoint
CREATE POLICY supplier_offer_availability_history_insert ON supplier_offer_availability_history
  FOR INSERT TO supplyhub_tenant
  WITH CHECK (
    supplyhub_auth.can_manage_supplier_catalog(supplier_organization_id)
    AND (actor_user_id IS NULL OR actor_user_id = supplyhub_auth.user_id())
    AND EXISTS (
      SELECT 1 FROM public.supplier_offers AS offer
      WHERE offer.id = supplier_offer_availability_history.offer_id
        AND offer.supplier_organization_id = supplier_offer_availability_history.supplier_organization_id
    )
  );