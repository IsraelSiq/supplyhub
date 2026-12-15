CREATE FUNCTION supplyhub_auth.is_invited(target uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT supplyhub_auth.is_member(supplyhub_auth.organization_id())
  AND EXISTS (
    SELECT FROM public.rfq_invites AS i
    WHERE i.rfq_id = target AND i.supplier_organization_id = supplyhub_auth.organization_id()
  )
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION supplyhub_auth.is_invited(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION supplyhub_auth.is_invited(uuid) TO supplyhub_tenant;
--> statement-breakpoint
GRANT SELECT ON rfqs, rfq_items, quotes, quote_items, quote_item_discount_tiers,
  quote_payment_terms, purchase_orders, purchase_order_items TO supplyhub_tenant;
--> statement-breakpoint
GRANT SELECT (id, rfq_id, supplier_organization_id, status, notified_via, notified_at, viewed_at, created_at, updated_at)
  ON rfq_invites TO supplyhub_tenant;
--> statement-breakpoint
ALTER TABLE rfqs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY rfq_read ON rfqs FOR SELECT TO supplyhub_tenant
USING (supplyhub_auth.is_member(buyer_organization_id) OR supplyhub_auth.is_invited(id));
--> statement-breakpoint
ALTER TABLE rfq_items ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY rfq_item_read ON rfq_items FOR SELECT TO supplyhub_tenant
USING (EXISTS (SELECT FROM public.rfqs AS r WHERE r.id = rfq_id));
--> statement-breakpoint
ALTER TABLE rfq_invites ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY rfq_invite_read ON rfq_invites FOR SELECT TO supplyhub_tenant
USING (supplyhub_auth.is_member(supplier_organization_id) OR EXISTS (
  SELECT FROM public.rfqs AS r WHERE r.id = rfq_id AND supplyhub_auth.is_member(r.buyer_organization_id)
));
--> statement-breakpoint
ALTER TABLE quotes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY quote_read ON quotes FOR SELECT TO supplyhub_tenant
USING (supplyhub_auth.is_member(supplier_organization_id) OR EXISTS (
  SELECT FROM public.rfqs AS r WHERE r.id = rfq_id AND supplyhub_auth.is_member(r.buyer_organization_id)
    AND quotes.status IN ('SUBMITTED', 'ACCEPTED', 'REJECTED')
));
--> statement-breakpoint
ALTER TABLE quote_items ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY quote_item_read ON quote_items FOR SELECT TO supplyhub_tenant
USING (EXISTS (SELECT FROM public.quotes AS q WHERE q.id = quote_id));
--> statement-breakpoint
ALTER TABLE quote_item_discount_tiers ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY quote_tier_read ON quote_item_discount_tiers FOR SELECT TO supplyhub_tenant
USING (EXISTS (SELECT FROM public.quote_items AS i WHERE i.id = quote_item_id));
--> statement-breakpoint
ALTER TABLE quote_payment_terms ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY quote_term_read ON quote_payment_terms FOR SELECT TO supplyhub_tenant
USING (EXISTS (SELECT FROM public.quotes AS q WHERE q.id = quote_id));
--> statement-breakpoint
ALTER TABLE purchase_orders ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY purchase_order_read ON purchase_orders FOR SELECT TO supplyhub_tenant
USING (supplyhub_auth.is_member(buyer_organization_id) OR supplyhub_auth.is_member(supplier_organization_id));
--> statement-breakpoint
ALTER TABLE purchase_order_items ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY purchase_order_item_read ON purchase_order_items FOR SELECT TO supplyhub_tenant
USING (EXISTS (SELECT FROM public.purchase_orders AS p WHERE p.id = purchase_order_id));
--> statement-breakpoint
CREATE FUNCTION supplyhub_auth.guard_order_snapshot() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Snapshot de pedido imutável.';
  END IF;
  IF TG_TABLE_NAME = 'purchase_orders' THEN
    IF (to_jsonb(OLD) - ARRAY['status', 'updated_at', 'invoice_file_key', 'boleto_file_key'])
      IS NOT DISTINCT FROM (to_jsonb(NEW) - ARRAY['status', 'updated_at', 'invoice_file_key', 'boleto_file_key']) THEN
      RETURN NEW;
    END IF;
  ELSIF (to_jsonb(OLD) - ARRAY['rfq_item_id', 'quote_item_id'])
    IS NOT DISTINCT FROM (to_jsonb(NEW) - ARRAY['rfq_item_id', 'quote_item_id']) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Snapshot de pedido imutável.';
END
$$;
--> statement-breakpoint
CREATE TRIGGER order_snapshot_guard BEFORE UPDATE OR DELETE ON purchase_orders
FOR EACH ROW EXECUTE FUNCTION supplyhub_auth.guard_order_snapshot();
--> statement-breakpoint
CREATE TRIGGER order_item_snapshot_guard BEFORE UPDATE OR DELETE ON purchase_order_items
FOR EACH ROW EXECUTE FUNCTION supplyhub_auth.guard_order_snapshot();
