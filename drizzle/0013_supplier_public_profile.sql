CREATE TYPE "public"."supplier_public_profile_review_status" AS ENUM('PENDING', 'APPROVED', 'REJECTED');--> statement-breakpoint
CREATE TABLE "supplier_public_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"slug" varchar(120) NOT NULL,
	"display_name" varchar(200) NOT NULL,
	"headline" varchar(160),
	"description" text,
	"website" text,
	"contact_email" text,
	"contact_phone" varchar(20),
	"contact_whatsapp" varchar(20),
	"show_contact_email" boolean DEFAULT false NOT NULL,
	"show_contact_phone" boolean DEFAULT false NOT NULL,
	"show_contact_whatsapp" boolean DEFAULT false NOT NULL,
	"show_coverage" boolean DEFAULT true NOT NULL,
	"show_offers" boolean DEFAULT true NOT NULL,
	"published" boolean DEFAULT false NOT NULL,
	"indexing_allowed" boolean DEFAULT false NOT NULL,
	"review_status" "supplier_public_profile_review_status" DEFAULT 'PENDING' NOT NULL,
	"review_note" text,
	"reviewed_at" timestamp with time zone,
	"reviewed_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "supplier_public_profiles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "supplier_public_profiles" ADD CONSTRAINT "supplier_public_profiles_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_public_profiles" ADD CONSTRAINT "supplier_public_profiles_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_public_profiles_org_uq" ON "supplier_public_profiles" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_public_profiles_slug_uq" ON "supplier_public_profiles" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "supplier_public_profiles_review_idx" ON "supplier_public_profiles" USING btree ("review_status","published");--> statement-breakpoint
REVOKE ALL ON TABLE supplier_public_profiles FROM PUBLIC;--> statement-breakpoint
GRANT SELECT ON supplier_public_profiles TO supplyhub_tenant;--> statement-breakpoint
GRANT INSERT ON supplier_public_profiles TO supplyhub_tenant;--> statement-breakpoint
GRANT UPDATE (slug, display_name, headline, description, website, contact_email, contact_phone, contact_whatsapp, show_contact_email, show_contact_phone, show_contact_whatsapp, show_coverage, show_offers, published, indexing_allowed, updated_at)
  ON supplier_public_profiles TO supplyhub_tenant;--> statement-breakpoint
CREATE POLICY supplier_public_profile_select ON supplier_public_profiles FOR SELECT TO supplyhub_tenant
  USING (supplyhub_auth.is_member(organization_id));--> statement-breakpoint
CREATE POLICY supplier_public_profile_insert ON supplier_public_profiles FOR INSERT TO supplyhub_tenant
  WITH CHECK (supplyhub_auth.is_member(organization_id, true));--> statement-breakpoint
CREATE POLICY supplier_public_profile_update ON supplier_public_profiles FOR UPDATE TO supplyhub_tenant
  USING (supplyhub_auth.is_member(organization_id, true))
  WITH CHECK (supplyhub_auth.is_member(organization_id, true));--> statement-breakpoint
CREATE FUNCTION supplyhub_auth.reset_supplier_public_profile_review()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF current_user = 'supplyhub_tenant' THEN
    NEW.review_status := 'PENDING';
    NEW.review_note := NULL;
    NEW.reviewed_at := NULL;
    NEW.reviewed_by_user_id := NULL;
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION supplyhub_auth.reset_supplier_public_profile_review() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER supplier_public_profiles_reset_review
  BEFORE INSERT OR UPDATE ON supplier_public_profiles
  FOR EACH ROW EXECUTE FUNCTION supplyhub_auth.reset_supplier_public_profile_review();
