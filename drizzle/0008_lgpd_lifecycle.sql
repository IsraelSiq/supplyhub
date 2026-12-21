CREATE TYPE "public"."lgpd_request_scope" AS ENUM('USER', 'ORGANIZATION');--> statement-breakpoint
CREATE TYPE "public"."lgpd_request_status" AS ENUM('OPEN', 'IN_PROGRESS', 'COMPLETED', 'REJECTED');--> statement-breakpoint
CREATE TYPE "public"."lgpd_request_type" AS ENUM('ACCESS', 'EXPORT', 'CORRECTION', 'ANONYMIZATION');--> statement-breakpoint
CREATE TABLE "lgpd_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"requester_user_id" uuid NOT NULL,
	"subject_user_id" uuid,
	"type" "lgpd_request_type" NOT NULL,
	"scope" "lgpd_request_scope" DEFAULT 'USER' NOT NULL,
	"status" "lgpd_request_status" DEFAULT 'OPEN' NOT NULL,
	"reason" text,
	"resolution_note" text,
	"due_at" timestamp with time zone NOT NULL,
	"export_object_id" uuid,
	"export_expires_at" timestamp with time zone,
	"handled_by_user_id" uuid,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lgpd_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "anonymized_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "anonymized_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "lgpd_requests" ADD CONSTRAINT "lgpd_requests_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lgpd_requests" ADD CONSTRAINT "lgpd_requests_requester_user_id_users_id_fk" FOREIGN KEY ("requester_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lgpd_requests" ADD CONSTRAINT "lgpd_requests_subject_user_id_users_id_fk" FOREIGN KEY ("subject_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lgpd_requests" ADD CONSTRAINT "lgpd_requests_export_object_id_private_storage_objects_id_fk" FOREIGN KEY ("export_object_id") REFERENCES "public"."private_storage_objects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lgpd_requests" ADD CONSTRAINT "lgpd_requests_handled_by_user_id_users_id_fk" FOREIGN KEY ("handled_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lgpd_requests_org_status_idx" ON "lgpd_requests" USING btree ("organization_id","status","created_at");--> statement-breakpoint
CREATE INDEX "lgpd_requests_requester_idx" ON "lgpd_requests" USING btree ("requester_user_id","created_at");--> statement-breakpoint
CREATE INDEX "lgpd_requests_due_idx" ON "lgpd_requests" USING btree ("status","due_at");--> statement-breakpoint
REVOKE ALL ON TABLE "lgpd_requests" FROM PUBLIC;--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE "lgpd_requests" TO supplyhub_tenant;--> statement-breakpoint
CREATE POLICY lgpd_requests_tenant_select ON "lgpd_requests"
FOR SELECT TO supplyhub_tenant
USING (
  supplyhub_auth.is_member(organization_id)
  AND (
    requester_user_id = supplyhub_auth.user_id()
    OR supplyhub_auth.is_member(organization_id, true)
  )
);--> statement-breakpoint
CREATE POLICY lgpd_requests_tenant_insert ON "lgpd_requests"
FOR INSERT TO supplyhub_tenant
WITH CHECK (
  supplyhub_auth.is_member(organization_id)
  AND requester_user_id = supplyhub_auth.user_id()
  AND (
    scope = 'USER'
    OR supplyhub_auth.is_member(organization_id, true)
  )
);