CREATE TYPE "public"."purchase_order_attachment_kind" AS ENUM('INVOICE', 'BOLETO', 'DELIVERY_PROOF', 'DIVERGENCE_EVIDENCE', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."purchase_order_divergence_reason" AS ENUM('SHORTAGE', 'EXCESS', 'DAMAGED', 'WRONG_ITEM', 'QUALITY_ISSUE', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."purchase_order_divergence_status" AS ENUM('OPEN', 'RESOLVED', 'WAIVED');--> statement-breakpoint
ALTER TYPE "public"."purchase_order_status" ADD VALUE 'PARTIALLY_RECEIVED' BEFORE 'DELIVERED';--> statement-breakpoint
CREATE TABLE "purchase_order_attachments" (
	"object_id" uuid PRIMARY KEY NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"uploaded_by_organization_id" uuid NOT NULL,
	"uploaded_by_user_id" uuid NOT NULL,
	"kind" "purchase_order_attachment_kind" DEFAULT 'OTHER' NOT NULL,
	"label" varchar(120),
	"event_id" uuid,
	"receipt_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "purchase_order_attachments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "purchase_order_divergences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"receipt_id" uuid,
	"purchase_order_item_id" uuid NOT NULL,
	"reported_by_organization_id" uuid NOT NULL,
	"reported_by_user_id" uuid NOT NULL,
	"reason" "purchase_order_divergence_reason" NOT NULL,
	"quantity" numeric(14, 3) NOT NULL,
	"description" text NOT NULL,
	"status" "purchase_order_divergence_status" DEFAULT 'OPEN' NOT NULL,
	"resolved_by_user_id" uuid,
	"resolved_at" timestamp with time zone,
	"resolution_notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_order_divergences_qty_positive" CHECK (("purchase_order_divergences"."quantity" > 0))
);
--> statement-breakpoint
ALTER TABLE "purchase_order_divergences" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "purchase_order_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"actor_organization_id" uuid NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"from_status" "purchase_order_status",
	"to_status" "purchase_order_status" NOT NULL,
	"reason" text,
	"idempotency_key" varchar(128),
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_order_events_scope_uq" UNIQUE("purchase_order_id","id")
);
--> statement-breakpoint
ALTER TABLE "purchase_order_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "purchase_order_receipt_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"receipt_id" uuid NOT NULL,
	"purchase_order_item_id" uuid NOT NULL,
	"accepted_quantity" numeric(14, 3) DEFAULT '0' NOT NULL,
	"rejected_quantity" numeric(14, 3) DEFAULT '0' NOT NULL,
	"rejection_reason" "purchase_order_divergence_reason",
	"excess_justification" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_order_receipt_items_uq" UNIQUE("receipt_id","purchase_order_item_id"),
	CONSTRAINT "purchase_order_receipt_items_qty_valid" CHECK (("purchase_order_receipt_items"."accepted_quantity" >= 0 AND "purchase_order_receipt_items"."rejected_quantity" >= 0 AND ("purchase_order_receipt_items"."rejected_quantity" = 0 OR "purchase_order_receipt_items"."rejection_reason" IS NOT NULL)))
);
--> statement-breakpoint
ALTER TABLE "purchase_order_receipt_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "purchase_order_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"buyer_organization_id" uuid NOT NULL,
	"recorded_by_user_id" uuid NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"location" varchar(200) NOT NULL,
	"notes" text,
	"idempotency_key" varchar(128) NOT NULL,
	"corrects_receipt_id" uuid,
	"correction_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_order_receipts_idempotency_uq" UNIQUE("purchase_order_id","idempotency_key"),
	CONSTRAINT "purchase_order_receipts_scope_uq" UNIQUE("purchase_order_id","id"),
	CONSTRAINT "purchase_order_receipts_corrects_uq" UNIQUE("corrects_receipt_id"),
	CONSTRAINT "purchase_order_receipts_correction_shape" CHECK ((
        ("purchase_order_receipts"."corrects_receipt_id" IS NULL AND "purchase_order_receipts"."correction_reason" IS NULL)
        OR ("purchase_order_receipts"."corrects_receipt_id" IS NOT NULL AND "purchase_order_receipts"."correction_reason" IS NOT NULL AND length(btrim("purchase_order_receipts"."correction_reason")) >= 3)
      ))
);
--> statement-breakpoint
ALTER TABLE "purchase_order_receipts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "purchase_order_attachments" ADD CONSTRAINT "purchase_order_attachments_object_id_private_storage_objects_id_fk" FOREIGN KEY ("object_id") REFERENCES "public"."private_storage_objects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_attachments" ADD CONSTRAINT "purchase_order_attachments_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_attachments" ADD CONSTRAINT "purchase_order_attachments_uploaded_by_organization_id_organizations_id_fk" FOREIGN KEY ("uploaded_by_organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_attachments" ADD CONSTRAINT "purchase_order_attachments_uploaded_by_user_id_users_id_fk" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_attachments" ADD CONSTRAINT "purchase_order_attachments_event_scope_fk" FOREIGN KEY ("purchase_order_id","event_id") REFERENCES "public"."purchase_order_events"("purchase_order_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_attachments" ADD CONSTRAINT "purchase_order_attachments_receipt_scope_fk" FOREIGN KEY ("purchase_order_id","receipt_id") REFERENCES "public"."purchase_order_receipts"("purchase_order_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_divergences" ADD CONSTRAINT "purchase_order_divergences_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_divergences" ADD CONSTRAINT "purchase_order_divergences_receipt_id_purchase_order_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."purchase_order_receipts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_divergences" ADD CONSTRAINT "purchase_order_divergences_purchase_order_item_id_purchase_order_items_id_fk" FOREIGN KEY ("purchase_order_item_id") REFERENCES "public"."purchase_order_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_divergences" ADD CONSTRAINT "purchase_order_divergences_reported_by_organization_id_organizations_id_fk" FOREIGN KEY ("reported_by_organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_divergences" ADD CONSTRAINT "purchase_order_divergences_reported_by_user_id_users_id_fk" FOREIGN KEY ("reported_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_divergences" ADD CONSTRAINT "purchase_order_divergences_resolved_by_user_id_users_id_fk" FOREIGN KEY ("resolved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_events" ADD CONSTRAINT "purchase_order_events_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_events" ADD CONSTRAINT "purchase_order_events_actor_organization_id_organizations_id_fk" FOREIGN KEY ("actor_organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_events" ADD CONSTRAINT "purchase_order_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_receipt_items" ADD CONSTRAINT "purchase_order_receipt_items_receipt_id_purchase_order_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."purchase_order_receipts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_receipt_items" ADD CONSTRAINT "purchase_order_receipt_items_purchase_order_item_id_purchase_order_items_id_fk" FOREIGN KEY ("purchase_order_item_id") REFERENCES "public"."purchase_order_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_receipts" ADD CONSTRAINT "purchase_order_receipts_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_receipts" ADD CONSTRAINT "purchase_order_receipts_buyer_organization_id_organizations_id_fk" FOREIGN KEY ("buyer_organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_receipts" ADD CONSTRAINT "purchase_order_receipts_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_receipts" ADD CONSTRAINT "purchase_order_receipts_corrects_scope_fk" FOREIGN KEY ("purchase_order_id","corrects_receipt_id") REFERENCES "public"."purchase_order_receipts"("purchase_order_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "purchase_order_attachments_po_idx" ON "purchase_order_attachments" USING btree ("purchase_order_id","created_at");--> statement-breakpoint
CREATE INDEX "purchase_order_divergences_po_idx" ON "purchase_order_divergences" USING btree ("purchase_order_id","created_at");--> statement-breakpoint
CREATE INDEX "purchase_order_divergences_item_idx" ON "purchase_order_divergences" USING btree ("purchase_order_item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_order_events_idempotency_uq" ON "purchase_order_events" USING btree ("purchase_order_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "purchase_order_events_po_created_idx" ON "purchase_order_events" USING btree ("purchase_order_id","created_at","id");--> statement-breakpoint
CREATE INDEX "purchase_order_receipt_items_po_item_idx" ON "purchase_order_receipt_items" USING btree ("purchase_order_item_id");--> statement-breakpoint
CREATE INDEX "purchase_order_receipts_po_created_idx" ON "purchase_order_receipts" USING btree ("purchase_order_id","created_at","id");
--> statement-breakpoint
CREATE FUNCTION supplyhub_auth.can_read_purchase_order(target uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT FROM public.purchase_orders AS po
    WHERE po.id = target
      AND (
        supplyhub_auth.is_member(po.buyer_organization_id)
        OR supplyhub_auth.is_member(po.supplier_organization_id)
      )
  )
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION supplyhub_auth.can_read_purchase_order(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION supplyhub_auth.can_read_purchase_order(uuid) TO supplyhub_tenant;
--> statement-breakpoint
REVOKE ALL ON TABLE
  purchase_order_events,
  purchase_order_attachments,
  purchase_order_receipts,
  purchase_order_receipt_items,
  purchase_order_divergences
FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT ON
  purchase_order_events,
  purchase_order_attachments,
  purchase_order_receipts,
  purchase_order_receipt_items,
  purchase_order_divergences
TO supplyhub_tenant;
--> statement-breakpoint
CREATE POLICY purchase_order_events_read ON purchase_order_events FOR SELECT TO supplyhub_tenant
USING (supplyhub_auth.can_read_purchase_order(purchase_order_id));
--> statement-breakpoint
CREATE POLICY purchase_order_attachments_read ON purchase_order_attachments FOR SELECT TO supplyhub_tenant
USING (supplyhub_auth.can_read_purchase_order(purchase_order_id));
--> statement-breakpoint
CREATE POLICY purchase_order_receipts_read ON purchase_order_receipts FOR SELECT TO supplyhub_tenant
USING (supplyhub_auth.can_read_purchase_order(purchase_order_id));
--> statement-breakpoint
CREATE POLICY purchase_order_receipt_items_read ON purchase_order_receipt_items FOR SELECT TO supplyhub_tenant
USING (EXISTS (
  SELECT FROM public.purchase_order_receipts AS r WHERE r.id = receipt_id
));
--> statement-breakpoint
CREATE POLICY purchase_order_divergences_read ON purchase_order_divergences FOR SELECT TO supplyhub_tenant
USING (supplyhub_auth.can_read_purchase_order(purchase_order_id));
--> statement-breakpoint
ALTER POLICY private_storage_objects_read ON private_storage_objects USING (
  (
    entity_type NOT IN ('lgpd_export', 'rfq_negotiation', 'purchase_order')
    AND supplyhub_auth.is_member(organization_id)
    AND (
      entity_type <> 'supplier_compliance_document'
      OR (supplyhub_auth.is_member(organization_id, true) AND EXISTS (
        SELECT 1 FROM public.organizations AS org
        WHERE org.id = private_storage_objects.organization_id
          AND org.is_supplier AND org.anonymized_at IS NULL
      ))
    )
  )
  OR (entity_type = 'rfq_negotiation' AND EXISTS (
    SELECT FROM public.rfq_negotiation_attachments AS a WHERE a.object_id = private_storage_objects.id
  ))
  OR (entity_type = 'purchase_order' AND EXISTS (
    SELECT FROM public.purchase_order_attachments AS a WHERE a.object_id = private_storage_objects.id
  ))
);
--> statement-breakpoint
CREATE FUNCTION supplyhub_auth.guard_order_history()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Histórico de pedido imutável.';
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION supplyhub_auth.guard_order_history() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER purchase_order_events_guard BEFORE UPDATE OR DELETE ON purchase_order_events
FOR EACH ROW EXECUTE FUNCTION supplyhub_auth.guard_order_history();
--> statement-breakpoint
CREATE TRIGGER purchase_order_attachments_guard BEFORE UPDATE OR DELETE ON purchase_order_attachments
FOR EACH ROW EXECUTE FUNCTION supplyhub_auth.guard_order_history();
--> statement-breakpoint
CREATE TRIGGER purchase_order_receipts_guard BEFORE UPDATE OR DELETE ON purchase_order_receipts
FOR EACH ROW EXECUTE FUNCTION supplyhub_auth.guard_order_history();
--> statement-breakpoint
CREATE TRIGGER purchase_order_receipt_items_guard BEFORE UPDATE OR DELETE ON purchase_order_receipt_items
FOR EACH ROW EXECUTE FUNCTION supplyhub_auth.guard_order_history();
--> statement-breakpoint
CREATE TRIGGER purchase_order_divergences_delete_guard BEFORE DELETE ON purchase_order_divergences
FOR EACH ROW EXECUTE FUNCTION supplyhub_auth.guard_order_history();