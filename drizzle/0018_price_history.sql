CREATE TYPE "public"."price_snapshot_source" AS ENUM('PUBLIC_OFFER', 'OWN_QUOTE', 'PURCHASED_ORDER');--> statement-breakpoint
CREATE TYPE "public"."price_snapshot_visibility" AS ENUM('PUBLIC', 'TENANT_PRIVATE');--> statement-breakpoint
CREATE TABLE "product_price_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"owner_organization_id" uuid,
	"supplier_organization_id" uuid,
	"source" "price_snapshot_source" NOT NULL,
	"visibility" "price_snapshot_visibility" NOT NULL,
	"offer_id" uuid,
	"quote_id" uuid,
	"quote_item_id" uuid,
	"purchase_order_id" uuid,
	"purchase_order_item_id" uuid,
	"currency" char(3) DEFAULT 'BRL' NOT NULL,
	"unit_price_cents" integer NOT NULL,
	"normalized_unit_price_cents" numeric(16, 4) NOT NULL,
	"base_unit" "base_unit" NOT NULL,
	"pack_unit" varchar(32) DEFAULT 'UN' NOT NULL,
	"pack_quantity" numeric(14, 3) DEFAULT '1' NOT NULL,
	"quantity" numeric(14, 3) DEFAULT '1' NOT NULL,
	"freight_type" "freight_type",
	"freight_cents" integer,
	"taxes_included" boolean,
	"unavailable_components" text[] DEFAULT '{}' NOT NULL,
	"observed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"valid_until" timestamp with time zone,
	"retain_until" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "product_price_snapshots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "product_price_snapshots" ADD CONSTRAINT "product_price_snapshots_product_id_canonical_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."canonical_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_price_snapshots" ADD CONSTRAINT "product_price_snapshots_owner_organization_id_organizations_id_fk" FOREIGN KEY ("owner_organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_price_snapshots" ADD CONSTRAINT "product_price_snapshots_supplier_organization_id_organizations_id_fk" FOREIGN KEY ("supplier_organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_price_snapshots" ADD CONSTRAINT "product_price_snapshots_offer_id_supplier_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."supplier_offers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_price_snapshots" ADD CONSTRAINT "product_price_snapshots_quote_id_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quotes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_price_snapshots" ADD CONSTRAINT "product_price_snapshots_quote_item_id_quote_items_id_fk" FOREIGN KEY ("quote_item_id") REFERENCES "public"."quote_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_price_snapshots" ADD CONSTRAINT "product_price_snapshots_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_price_snapshots" ADD CONSTRAINT "product_price_snapshots_purchase_order_item_id_purchase_order_items_id_fk" FOREIGN KEY ("purchase_order_item_id") REFERENCES "public"."purchase_order_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "product_price_snapshots_product_observed_idx" ON "product_price_snapshots" USING btree ("product_id","observed_at");--> statement-breakpoint
CREATE INDEX "product_price_snapshots_owner_product_observed_idx" ON "product_price_snapshots" USING btree ("owner_organization_id","product_id","observed_at");--> statement-breakpoint
CREATE INDEX "product_price_snapshots_supplier_observed_idx" ON "product_price_snapshots" USING btree ("supplier_organization_id","observed_at");--> statement-breakpoint
CREATE INDEX "product_price_snapshots_retain_until_idx" ON "product_price_snapshots" USING btree ("retain_until");--> statement-breakpoint
ALTER TABLE "product_price_snapshots" ADD CONSTRAINT "product_price_snapshots_visibility_consistency" CHECK ((("visibility" = 'PUBLIC' AND "owner_organization_id" IS NULL AND "source" = 'PUBLIC_OFFER') OR ("visibility" = 'TENANT_PRIVATE' AND "owner_organization_id" IS NOT NULL AND "source" IN ('OWN_QUOTE', 'PURCHASED_ORDER'))));--> statement-breakpoint
ALTER TABLE "product_price_snapshots" ADD CONSTRAINT "product_price_snapshots_prices_non_negative" CHECK ("unit_price_cents" >= 0 AND "normalized_unit_price_cents" >= 0 AND ("freight_cents" IS NULL OR "freight_cents" >= 0));--> statement-breakpoint
ALTER TABLE "product_price_snapshots" ADD CONSTRAINT "product_price_snapshots_quantities_positive" CHECK ("pack_quantity" > 0 AND "quantity" > 0);--> statement-breakpoint
REVOKE ALL ON TABLE "product_price_snapshots" FROM PUBLIC;--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE "product_price_snapshots" TO supplyhub_tenant;--> statement-breakpoint
CREATE POLICY product_price_snapshots_select ON "product_price_snapshots" FOR SELECT TO supplyhub_tenant
  USING (
    (
      visibility = 'TENANT_PRIVATE'
      AND supplyhub_auth.is_member(owner_organization_id)
    )
    OR (
      visibility = 'PUBLIC'
      AND source = 'PUBLIC_OFFER'
      AND supplyhub_auth.is_member(supplyhub_auth.organization_id())
    )
  );--> statement-breakpoint
CREATE POLICY product_price_snapshots_insert ON "product_price_snapshots" FOR INSERT TO supplyhub_tenant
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