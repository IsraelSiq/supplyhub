CREATE SCHEMA "supplyhub_auth";--> statement-breakpoint
CREATE TABLE "supplyhub_auth"."auth_credentials" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"password_hash" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supplyhub_auth"."auth_login_attempts" (
	"email" text PRIMARY KEY NOT NULL,
	"attempts" integer NOT NULL,
	"resets_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supplyhub_auth"."auth_sessions" (
	"token_hash" char(64) PRIMARY KEY NOT NULL,
	"membership_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organization_addresses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"label" text NOT NULL,
	"cep" char(8) NOT NULL,
	"state" char(2) NOT NULL,
	"city" text NOT NULL,
	"address_line" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TYPE "public"."membership_role" RENAME VALUE 'BUYER' TO 'BUYER_AGENT';--> statement-breakpoint
ALTER TYPE "public"."membership_role" RENAME VALUE 'SUPPLIER_AGENT' TO 'SALES_AGENT';--> statement-breakpoint
ALTER TABLE "supplyhub_auth"."auth_credentials" ADD CONSTRAINT "auth_credentials_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplyhub_auth"."auth_sessions" ADD CONSTRAINT "auth_sessions_membership_id_memberships_id_fk" FOREIGN KEY ("membership_id") REFERENCES "public"."memberships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_addresses" ADD CONSTRAINT "organization_addresses_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "auth_login_attempts_resets_at_idx" ON "supplyhub_auth"."auth_login_attempts" USING btree ("resets_at");--> statement-breakpoint
CREATE INDEX "auth_sessions_expires_at_idx" ON "supplyhub_auth"."auth_sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "organization_addresses_org_idx" ON "organization_addresses" USING btree ("organization_id");--> statement-breakpoint

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supplyhub_tenant') THEN
    CREATE ROLE supplyhub_tenant NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END
$$;--> statement-breakpoint
GRANT supplyhub_tenant TO CURRENT_USER WITH INHERIT FALSE;--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO supplyhub_tenant;--> statement-breakpoint
GRANT SELECT ON organizations, memberships, organization_addresses, supplier_coverage_areas TO supplyhub_tenant;--> statement-breakpoint
GRANT UPDATE (legal_name, trade_name, cnpj, is_buyer, is_supplier, email, phone, whatsapp, cep, state, city, address_line, updated_at)
  ON organizations TO supplyhub_tenant;--> statement-breakpoint
GRANT INSERT, DELETE ON organization_addresses, supplier_coverage_areas TO supplyhub_tenant;--> statement-breakpoint

GRANT USAGE ON SCHEMA supplyhub_auth TO supplyhub_tenant;--> statement-breakpoint
CREATE FUNCTION supplyhub_auth.organization_id() RETURNS uuid LANGUAGE sql STABLE
  SET search_path = pg_catalog
  AS $$ SELECT nullif(current_setting('supplyhub.organization_id', true), '')::uuid $$;--> statement-breakpoint
CREATE FUNCTION supplyhub_auth.user_id() RETURNS uuid LANGUAGE sql STABLE
  SET search_path = pg_catalog
  AS $$ SELECT nullif(current_setting('supplyhub.user_id', true), '')::uuid $$;--> statement-breakpoint
CREATE FUNCTION supplyhub_auth.is_member(target uuid, managers_only boolean DEFAULT false)
  RETURNS boolean LANGUAGE sql STABLE
  SET search_path = pg_catalog
  AS $$
    SELECT target = supplyhub_auth.organization_id() AND EXISTS (
      SELECT 1 FROM public.memberships AS m
      WHERE m.organization_id = target
        AND m.user_id = supplyhub_auth.user_id()
        AND (NOT managers_only OR m.role IN ('OWNER', 'ADMIN'))
    )
  $$;--> statement-breakpoint

ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY own_membership_select ON memberships FOR SELECT TO supplyhub_tenant
  USING (organization_id = supplyhub_auth.organization_id() AND user_id = supplyhub_auth.user_id());--> statement-breakpoint
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY organization_select ON organizations FOR SELECT TO supplyhub_tenant
  USING (supplyhub_auth.is_member(id));--> statement-breakpoint
CREATE POLICY organization_update ON organizations FOR UPDATE TO supplyhub_tenant
  USING (supplyhub_auth.is_member(id, true)) WITH CHECK (supplyhub_auth.is_member(id, true));--> statement-breakpoint
ALTER TABLE organization_addresses ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY address_select ON organization_addresses FOR SELECT TO supplyhub_tenant
  USING (supplyhub_auth.is_member(organization_id));--> statement-breakpoint
CREATE POLICY address_insert ON organization_addresses FOR INSERT TO supplyhub_tenant
  WITH CHECK (supplyhub_auth.is_member(organization_id, true));--> statement-breakpoint
CREATE POLICY address_delete ON organization_addresses FOR DELETE TO supplyhub_tenant
  USING (supplyhub_auth.is_member(organization_id, true));--> statement-breakpoint
ALTER TABLE supplier_coverage_areas ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY coverage_select ON supplier_coverage_areas FOR SELECT TO supplyhub_tenant
  USING (supplyhub_auth.is_member(organization_id));--> statement-breakpoint
CREATE POLICY coverage_insert ON supplier_coverage_areas FOR INSERT TO supplyhub_tenant
  WITH CHECK (supplyhub_auth.is_member(organization_id, true) AND EXISTS (
    SELECT 1 FROM public.organizations AS org WHERE org.id = organization_id AND org.is_supplier
  ));--> statement-breakpoint
CREATE POLICY coverage_delete ON supplier_coverage_areas FOR DELETE TO supplyhub_tenant
  USING (supplyhub_auth.is_member(organization_id, true));