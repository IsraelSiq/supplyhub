CREATE TABLE "supplyhub_auth"."route_rate_limit_buckets" (
	"key" varchar(64) PRIMARY KEY NOT NULL,
	"attempts" integer NOT NULL,
	"resets_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "supplyhub_auth"."route_rate_limit_buckets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "supplyhub_auth"."auth_credentials" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "supplyhub_auth"."auth_login_attempts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "supplyhub_auth"."auth_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "memberships" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "organization_addresses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "organizations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "supplier_coverage_areas" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "organization_documents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "canonical_products" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "categories" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "product_aliases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "segments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "supplier_offer_price_tiers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "supplier_offers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rfq_invites" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rfq_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rfqs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "quote_item_discount_tiers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "quote_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "quote_payment_terms" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "quotes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "purchase_order_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "purchase_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "outbox_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "route_rate_limit_buckets_resets_at_idx" ON "supplyhub_auth"."route_rate_limit_buckets" USING btree ("resets_at");--> statement-breakpoint
REVOKE ALL ON TABLE
  organizations, memberships, users, organization_addresses, supplier_coverage_areas,
  organization_documents, private_storage_objects, lgpd_requests,
  segments, categories, canonical_products, product_aliases, supplier_offers, supplier_offer_price_tiers,
  rfqs, rfq_items, rfq_invites, quotes, quote_items, quote_item_discount_tiers,
  quote_payment_terms, purchase_orders, purchase_order_items, audit_logs, outbox_events
FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON ALL TABLES IN SCHEMA supplyhub_auth FROM PUBLIC, supplyhub_tenant;--> statement-breakpoint
REVOKE ALL ON TABLE audit_logs, outbox_events FROM supplyhub_tenant;--> statement-breakpoint
CREATE POLICY outbox_events_privileged_access ON outbox_events
  FOR ALL USING (current_user <> 'supplyhub_tenant') WITH CHECK (current_user <> 'supplyhub_tenant');--> statement-breakpoint
CREATE POLICY auth_credentials_privileged_access ON supplyhub_auth.auth_credentials
  FOR ALL USING (current_user <> 'supplyhub_tenant') WITH CHECK (current_user <> 'supplyhub_tenant');--> statement-breakpoint
CREATE POLICY auth_sessions_privileged_access ON supplyhub_auth.auth_sessions
  FOR ALL USING (current_user <> 'supplyhub_tenant') WITH CHECK (current_user <> 'supplyhub_tenant');--> statement-breakpoint
CREATE POLICY auth_login_attempts_privileged_access ON supplyhub_auth.auth_login_attempts
  FOR ALL USING (current_user <> 'supplyhub_tenant') WITH CHECK (current_user <> 'supplyhub_tenant');--> statement-breakpoint
CREATE POLICY route_rate_limit_buckets_privileged_access ON supplyhub_auth.route_rate_limit_buckets
  FOR ALL USING (current_user <> 'supplyhub_tenant') WITH CHECK (current_user <> 'supplyhub_tenant');--> statement-breakpoint
CREATE POLICY users_privileged_access ON users
  FOR ALL USING (current_user <> 'supplyhub_tenant') WITH CHECK (current_user <> 'supplyhub_tenant');--> statement-breakpoint
REVOKE ALL ON FUNCTION supplyhub_auth.organization_id(), supplyhub_auth.user_id(),
  supplyhub_auth.is_member(uuid, boolean), supplyhub_auth.guard_order_snapshot(),
  supplyhub_auth.guard_audit_log_immutability() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION supplyhub_auth.organization_id(), supplyhub_auth.user_id(),
  supplyhub_auth.is_member(uuid, boolean) TO supplyhub_tenant;--> statement-breakpoint
CREATE FUNCTION supplyhub_auth.tenant_organization_status()
RETURNS public.organization_status LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT org.status
  FROM public.organizations AS org
  JOIN public.memberships AS member ON member.organization_id = org.id
  JOIN public.users AS actor ON actor.id = member.user_id
  WHERE org.id = supplyhub_auth.organization_id()
    AND actor.id = supplyhub_auth.user_id()
    AND actor.anonymized_at IS NULL
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION supplyhub_auth.tenant_organization_status() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION supplyhub_auth.tenant_organization_status() TO supplyhub_tenant;--> statement-breakpoint
CREATE OR REPLACE FUNCTION supplyhub_auth.is_member(target uuid, managers_only boolean DEFAULT false)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT target = supplyhub_auth.organization_id()
    AND supplyhub_auth.tenant_organization_status() <> 'SUSPENDED'
    AND EXISTS (
      SELECT 1 FROM public.memberships AS member
      WHERE member.organization_id = target
        AND member.user_id = supplyhub_auth.user_id()
        AND (NOT managers_only OR member.role IN ('OWNER', 'ADMIN'))
    )
$$;--> statement-breakpoint
ALTER POLICY own_membership_select ON memberships USING (
  organization_id = supplyhub_auth.organization_id()
  AND user_id = supplyhub_auth.user_id()
  AND supplyhub_auth.tenant_organization_status() <> 'SUSPENDED'
);--> statement-breakpoint
GRANT SELECT ON users TO supplyhub_tenant;--> statement-breakpoint
CREATE POLICY users_self_read ON users FOR SELECT TO supplyhub_tenant USING (
  id = supplyhub_auth.user_id() AND supplyhub_auth.is_member(supplyhub_auth.organization_id())
);--> statement-breakpoint
GRANT SELECT (id, organization_id, type, status, valid_until, verified_at, created_at, updated_at)
  ON organization_documents TO supplyhub_tenant;--> statement-breakpoint
CREATE POLICY organization_documents_read ON organization_documents FOR SELECT TO supplyhub_tenant
  USING (supplyhub_auth.is_member(organization_id));--> statement-breakpoint
GRANT SELECT (id, organization_id, entity_type, entity_id, mime, size_bytes, retain_until, scan_status, created_at)
  ON private_storage_objects TO supplyhub_tenant;--> statement-breakpoint
CREATE POLICY private_storage_objects_read ON private_storage_objects FOR SELECT TO supplyhub_tenant
  USING (supplyhub_auth.is_member(organization_id) AND entity_type <> 'lgpd_export');--> statement-breakpoint
ALTER POLICY canonical_product_read ON canonical_products
  USING (supplyhub_auth.is_member(supplyhub_auth.organization_id()));--> statement-breakpoint
CREATE POLICY segments_read ON segments FOR SELECT TO supplyhub_tenant
  USING (supplyhub_auth.is_member(supplyhub_auth.organization_id()));--> statement-breakpoint
CREATE POLICY categories_read ON categories FOR SELECT TO supplyhub_tenant
  USING (supplyhub_auth.is_member(supplyhub_auth.organization_id()));--> statement-breakpoint
CREATE POLICY product_aliases_read ON product_aliases FOR SELECT TO supplyhub_tenant
  USING (supplyhub_auth.is_member(supplyhub_auth.organization_id()));--> statement-breakpoint
REVOKE INSERT ON lgpd_requests FROM supplyhub_tenant;--> statement-breakpoint
GRANT INSERT (organization_id, requester_user_id, subject_user_id, type, scope, reason, due_at)
  ON lgpd_requests TO supplyhub_tenant;--> statement-breakpoint
ALTER POLICY lgpd_requests_tenant_insert ON lgpd_requests WITH CHECK (
  supplyhub_auth.is_member(organization_id)
  AND requester_user_id = supplyhub_auth.user_id()
  AND (
    (scope = 'USER' AND subject_user_id = supplyhub_auth.user_id())
    OR (scope = 'ORGANIZATION' AND subject_user_id IS NULL AND supplyhub_auth.is_member(organization_id, true))
  )
);