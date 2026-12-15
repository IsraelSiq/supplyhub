CREATE FUNCTION supplyhub_auth.can_manage_supplier_catalog(target uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT supplyhub_auth.is_member(target)
    AND EXISTS (
      SELECT FROM public.organizations AS org
      WHERE org.id = target AND org.is_supplier AND org.status <> 'SUSPENDED'
    )
    AND EXISTS (
      SELECT FROM public.memberships AS member
      WHERE member.organization_id = target AND member.user_id = supplyhub_auth.user_id()
        AND member.role IN ('OWNER', 'ADMIN', 'SALES_AGENT')
    )
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION supplyhub_auth.can_manage_supplier_catalog(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION supplyhub_auth.can_manage_supplier_catalog(uuid) TO supplyhub_tenant;
--> statement-breakpoint
GRANT SELECT ON segments, categories, product_aliases TO supplyhub_tenant;
--> statement-breakpoint
GRANT SELECT, INSERT ON canonical_products TO supplyhub_tenant;
--> statement-breakpoint
ALTER TABLE canonical_products ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY canonical_product_read ON canonical_products FOR SELECT TO supplyhub_tenant
USING (true);
--> statement-breakpoint
CREATE POLICY canonical_product_insert ON canonical_products FOR INSERT TO supplyhub_tenant
WITH CHECK (supplyhub_auth.can_manage_supplier_catalog(supplyhub_auth.organization_id()));
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON supplier_offers TO supplyhub_tenant;
--> statement-breakpoint
GRANT UPDATE (sku, price_mode, reference_price_cents, pack_unit, pack_quantity, min_order_quantity, is_active, updated_at)
ON supplier_offers TO supplyhub_tenant;
--> statement-breakpoint
ALTER TABLE supplier_offers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY supplier_offer_read ON supplier_offers FOR SELECT TO supplyhub_tenant
USING (supplyhub_auth.is_member(supplier_organization_id));
--> statement-breakpoint
CREATE POLICY supplier_offer_manage ON supplier_offers FOR ALL TO supplyhub_tenant
USING (supplyhub_auth.can_manage_supplier_catalog(supplier_organization_id))
WITH CHECK (supplyhub_auth.can_manage_supplier_catalog(supplier_organization_id));
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON supplier_offer_price_tiers TO supplyhub_tenant;
--> statement-breakpoint
ALTER TABLE supplier_offer_price_tiers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY supplier_offer_tier_read ON supplier_offer_price_tiers FOR SELECT TO supplyhub_tenant
USING (EXISTS (SELECT FROM public.supplier_offers AS offer WHERE offer.id = offer_id));
--> statement-breakpoint
CREATE POLICY supplier_offer_tier_manage ON supplier_offer_price_tiers FOR ALL TO supplyhub_tenant
USING (EXISTS (
  SELECT FROM public.supplier_offers AS offer
  WHERE offer.id = offer_id AND supplyhub_auth.can_manage_supplier_catalog(offer.supplier_organization_id)
))
WITH CHECK (EXISTS (
  SELECT FROM public.supplier_offers AS offer
  WHERE offer.id = offer_id AND supplyhub_auth.can_manage_supplier_catalog(offer.supplier_organization_id)
));
