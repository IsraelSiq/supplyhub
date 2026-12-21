CREATE TYPE "public"."purchase_requisition_event_type" AS ENUM('CREATED', 'UPDATED', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CANCELLED', 'CONVERTED_TO_RFQ');--> statement-breakpoint
CREATE TYPE "public"."purchase_requisition_status" AS ENUM('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CONVERTED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."purchase_requisition_urgency" AS ENUM('LOW', 'NORMAL', 'HIGH', 'URGENT');--> statement-breakpoint
CREATE TABLE "purchase_requisition_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"requisition_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"actor_user_id" uuid,
	"event_type" "purchase_requisition_event_type" NOT NULL,
	"from_status" "purchase_requisition_status",
	"to_status" "purchase_requisition_status" NOT NULL,
	"reason" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "purchase_requisition_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "purchase_requisition_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"requisition_id" uuid NOT NULL,
	"product_id" uuid,
	"description" text NOT NULL,
	"specifications" text,
	"quantity" numeric(14, 3) NOT NULL,
	"unit" "base_unit" DEFAULT 'UN' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_requisition_items_qty_positive" CHECK ("purchase_requisition_items"."quantity" > 0)
);
--> statement-breakpoint
ALTER TABLE "purchase_requisition_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "purchase_requisitions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"requester_user_id" uuid NOT NULL,
	"title" text NOT NULL,
	"justification" text NOT NULL,
	"cost_center" varchar(120),
	"urgency" "purchase_requisition_urgency" DEFAULT 'NORMAL' NOT NULL,
	"status" "purchase_requisition_status" DEFAULT 'DRAFT' NOT NULL,
	"delivery_cep" char(8),
	"delivery_state" char(2),
	"delivery_city" text,
	"submitted_at" timestamp with time zone,
	"decided_by_user_id" uuid,
	"decided_at" timestamp with time zone,
	"decision_reason" text,
	"converted_rfq_id" uuid,
	"converted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "purchase_requisitions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "purchase_requisition_events" ADD CONSTRAINT "purchase_requisition_events_requisition_id_purchase_requisitions_id_fk" FOREIGN KEY ("requisition_id") REFERENCES "public"."purchase_requisitions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requisition_events" ADD CONSTRAINT "purchase_requisition_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requisition_events" ADD CONSTRAINT "purchase_requisition_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requisition_items" ADD CONSTRAINT "purchase_requisition_items_requisition_id_purchase_requisitions_id_fk" FOREIGN KEY ("requisition_id") REFERENCES "public"."purchase_requisitions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requisition_items" ADD CONSTRAINT "purchase_requisition_items_product_id_canonical_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."canonical_products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requisitions" ADD CONSTRAINT "purchase_requisitions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requisitions" ADD CONSTRAINT "purchase_requisitions_requester_user_id_users_id_fk" FOREIGN KEY ("requester_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requisitions" ADD CONSTRAINT "purchase_requisitions_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requisitions" ADD CONSTRAINT "purchase_requisitions_converted_rfq_id_rfqs_id_fk" FOREIGN KEY ("converted_rfq_id") REFERENCES "public"."rfqs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "purchase_requisition_events_req_created_idx" ON "purchase_requisition_events" USING btree ("requisition_id","created_at");--> statement-breakpoint
CREATE INDEX "purchase_requisition_events_org_idx" ON "purchase_requisition_events" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "purchase_requisition_items_req_idx" ON "purchase_requisition_items" USING btree ("requisition_id");--> statement-breakpoint
CREATE INDEX "purchase_requisitions_org_status_idx" ON "purchase_requisitions" USING btree ("organization_id","status","created_at");--> statement-breakpoint
CREATE INDEX "purchase_requisitions_org_requester_idx" ON "purchase_requisitions" USING btree ("organization_id","requester_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_requisitions_converted_rfq_uq" ON "purchase_requisitions" USING btree ("converted_rfq_id");--> statement-breakpoint
REVOKE ALL ON TABLE
  purchase_requisitions, purchase_requisition_items, purchase_requisition_events
FROM PUBLIC;--> statement-breakpoint
GRANT SELECT ON purchase_requisitions, purchase_requisition_items, purchase_requisition_events
  TO supplyhub_tenant;--> statement-breakpoint
CREATE POLICY purchase_requisitions_read ON purchase_requisitions FOR SELECT TO supplyhub_tenant
  USING (supplyhub_auth.is_member(organization_id));--> statement-breakpoint
CREATE POLICY purchase_requisition_items_read ON purchase_requisition_items FOR SELECT TO supplyhub_tenant
  USING (EXISTS (SELECT FROM public.purchase_requisitions AS pr WHERE pr.id = requisition_id));--> statement-breakpoint
CREATE POLICY purchase_requisition_events_read ON purchase_requisition_events FOR SELECT TO supplyhub_tenant
  USING (supplyhub_auth.is_member(organization_id));