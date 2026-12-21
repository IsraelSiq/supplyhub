ALTER POLICY ingestion_jobs_update ON ingestion_jobs
  WITH CHECK (
    supplyhub_auth.can_manage_supplier_catalog(supplier_organization_id)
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
ALTER POLICY lgpd_requests_tenant_select ON lgpd_requests
  USING (
    supplyhub_auth.is_member(organization_id)
    AND (
      (scope = 'USER' AND requester_user_id = supplyhub_auth.user_id())
      OR supplyhub_auth.is_member(organization_id, true)
    )
  );--> statement-breakpoint
ALTER POLICY supplier_public_profile_insert ON supplier_public_profiles
  WITH CHECK (
    supplyhub_auth.is_member(organization_id, true)
    AND EXISTS (
      SELECT 1 FROM public.organizations AS org
      WHERE org.id = supplier_public_profiles.organization_id
        AND org.is_supplier
    )
  );--> statement-breakpoint
ALTER POLICY product_price_snapshots_insert ON product_price_snapshots
  WITH CHECK (
    (
      visibility = 'PUBLIC'
      AND source = 'PUBLIC_OFFER'
      AND owner_organization_id IS NULL
      AND supplier_organization_id IS NOT NULL
      AND supplyhub_auth.can_manage_supplier_catalog(supplier_organization_id)
      AND offer_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.supplier_offers AS offer
        WHERE offer.id = product_price_snapshots.offer_id
          AND offer.supplier_organization_id = product_price_snapshots.supplier_organization_id
          AND offer.product_id = product_price_snapshots.product_id
      )
    )
    OR (
      visibility = 'TENANT_PRIVATE'
      AND supplyhub_auth.is_member(owner_organization_id)
      AND EXISTS (
        SELECT 1 FROM public.memberships AS member
        WHERE member.organization_id = product_price_snapshots.owner_organization_id
          AND member.user_id = supplyhub_auth.user_id()
          AND member.role IN ('OWNER', 'ADMIN', 'BUYER_AGENT', 'SALES_AGENT')
      )
      AND (
        (
          source = 'OWN_QUOTE'
          AND quote_id IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM public.quotes AS q
            JOIN public.rfqs AS r ON r.id = q.rfq_id
            WHERE q.id = product_price_snapshots.quote_id
              AND (
                q.supplier_organization_id = product_price_snapshots.owner_organization_id
                OR r.buyer_organization_id = product_price_snapshots.owner_organization_id
              )
          )
        )
        OR (
          source = 'PURCHASED_ORDER'
          AND purchase_order_id IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM public.purchase_orders AS po
            WHERE po.id = product_price_snapshots.purchase_order_id
              AND (
                po.buyer_organization_id = product_price_snapshots.owner_organization_id
                OR po.supplier_organization_id = product_price_snapshots.owner_organization_id
              )
          )
        )
      )
    )
  );
