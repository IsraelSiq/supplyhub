CREATE TABLE "purchase_order_fiscal_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"actor_organization_id" uuid NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"revision" varchar(64) NOT NULL,
	"decision" varchar(12) NOT NULL,
	"reason" text NOT NULL,
	"comparison" jsonb NOT NULL,
	"document_ids" jsonb NOT NULL,
	"receipt_ids" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_order_fiscal_decisions_decision_ck" CHECK ("purchase_order_fiscal_decisions"."decision" in ('CONFIRMED', 'DIVERGENT', 'RESOLVED')),
	CONSTRAINT "purchase_order_fiscal_decisions_reason_ck" CHECK (length(btrim("purchase_order_fiscal_decisions"."reason")) between 3 and 2000)
);
--> statement-breakpoint
ALTER TABLE "purchase_order_fiscal_decisions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "purchase_order_fiscal_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"object_id" uuid NOT NULL,
	"reference" varchar(64) NOT NULL,
	"source" varchar(12) NOT NULL,
	"uploaded_by_organization_id" uuid NOT NULL,
	"uploaded_by_user_id" uuid NOT NULL,
	"fields" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_order_fiscal_documents_object_id_unique" UNIQUE("object_id"),
	CONSTRAINT "purchase_order_fiscal_documents_reference_uq" UNIQUE("purchase_order_id","reference"),
	CONSTRAINT "purchase_order_fiscal_documents_source_ck" CHECK ("purchase_order_fiscal_documents"."source" in ('NFE_XML', 'ATTACHMENT'))
);
--> statement-breakpoint
ALTER TABLE "purchase_order_fiscal_documents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "purchase_order_fiscal_decisions" ADD CONSTRAINT "purchase_order_fiscal_decisions_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_fiscal_decisions" ADD CONSTRAINT "purchase_order_fiscal_decisions_actor_organization_id_organizations_id_fk" FOREIGN KEY ("actor_organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_fiscal_decisions" ADD CONSTRAINT "purchase_order_fiscal_decisions_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_fiscal_documents" ADD CONSTRAINT "purchase_order_fiscal_documents_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_fiscal_documents" ADD CONSTRAINT "purchase_order_fiscal_documents_object_id_private_storage_objects_id_fk" FOREIGN KEY ("object_id") REFERENCES "public"."private_storage_objects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_fiscal_documents" ADD CONSTRAINT "purchase_order_fiscal_documents_uploaded_by_organization_id_organizations_id_fk" FOREIGN KEY ("uploaded_by_organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_fiscal_documents" ADD CONSTRAINT "purchase_order_fiscal_documents_uploaded_by_user_id_users_id_fk" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "purchase_order_fiscal_decisions_order_idx" ON "purchase_order_fiscal_decisions" USING btree ("purchase_order_id","created_at","id");
--> statement-breakpoint
REVOKE ALL ON TABLE public.purchase_order_fiscal_documents, public.purchase_order_fiscal_decisions FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT ON TABLE public.purchase_order_fiscal_documents, public.purchase_order_fiscal_decisions TO supplyhub_tenant;
--> statement-breakpoint
CREATE POLICY purchase_order_fiscal_documents_read ON public.purchase_order_fiscal_documents FOR SELECT TO supplyhub_tenant
USING (supplyhub_auth.can_read_purchase_order(purchase_order_fiscal_documents.purchase_order_id));
--> statement-breakpoint
CREATE POLICY purchase_order_fiscal_decisions_read ON public.purchase_order_fiscal_decisions FOR SELECT TO supplyhub_tenant
USING (supplyhub_auth.can_read_purchase_order(purchase_order_fiscal_decisions.purchase_order_id));
--> statement-breakpoint
CREATE POLICY private_storage_fiscal_route_only ON public.private_storage_objects AS RESTRICTIVE FOR SELECT TO supplyhub_tenant
USING (private_storage_objects.entity_type <> 'purchase_order_fiscal');
--> statement-breakpoint
CREATE TRIGGER purchase_order_fiscal_documents_guard BEFORE UPDATE OR DELETE ON public.purchase_order_fiscal_documents
FOR EACH ROW EXECUTE FUNCTION supplyhub_auth.guard_order_history();
--> statement-breakpoint
CREATE TRIGGER purchase_order_fiscal_decisions_guard BEFORE UPDATE OR DELETE ON public.purchase_order_fiscal_decisions
FOR EACH ROW EXECUTE FUNCTION supplyhub_auth.guard_order_history();