CREATE TYPE "public"."ai_confidence_band" AS ENUM('HIGH', 'MEDIUM', 'LOW', 'NONE');--> statement-breakpoint
CREATE TYPE "public"."ai_review_status" AS ENUM('PENDING_REVIEW', 'LOW_CONFIDENCE', 'PROVIDER_UNAVAILABLE', 'APPROVED', 'REJECTED', 'APPLIED', 'EXPIRED');--> statement-breakpoint
CREATE TYPE "public"."ai_suggestion_domain" AS ENUM('CATALOG_DESCRIPTION', 'CATALOG_ALIAS', 'CATEGORY_CLASSIFICATION', 'RFQ_DRAFT', 'REQUISITION_DRAFT', 'SUPPLIER_PROFILE_COPY', 'COMMERCIAL_ACTION');--> statement-breakpoint
CREATE TYPE "public"."ai_suggestion_event_type" AS ENUM('GENERATED', 'PROVIDER_FAILED', 'FLAGGED_LOW_CONFIDENCE', 'APPROVED', 'REJECTED', 'APPLIED', 'APPLY_DENIED', 'EXPIRED');--> statement-breakpoint
CREATE TYPE "public"."ai_suggestion_origin" AS ENUM('AI_GENERATED', 'RULE_BASED', 'HYBRID');--> statement-breakpoint
CREATE TABLE "ai_suggestion_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"suggestion_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"actor_user_id" uuid,
	"event_type" "ai_suggestion_event_type" NOT NULL,
	"from_status" "ai_review_status",
	"to_status" "ai_review_status" NOT NULL,
	"reason" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_suggestion_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ai_suggestions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"requested_by_user_id" uuid,
	"target_domain" "ai_suggestion_domain" NOT NULL,
	"target_entity_type" varchar(60) NOT NULL,
	"target_entity_id" uuid,
	"origin" "ai_suggestion_origin" DEFAULT 'AI_GENERATED' NOT NULL,
	"provider" varchar(80) NOT NULL,
	"model_name" varchar(120) NOT NULL,
	"model_version" varchar(80) NOT NULL,
	"confidence_score" numeric(4, 3),
	"confidence_band" "ai_confidence_band" NOT NULL,
	"review_status" "ai_review_status" NOT NULL,
	"requires_commercial_confirmation" boolean DEFAULT false NOT NULL,
	"input_hash" char(64) NOT NULL,
	"minimized_fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"stripped_fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"suggested_payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"rationale" text,
	"grounded_sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"failure_code" varchar(80),
	"failure_message" text,
	"reviewed_by_user_id" uuid,
	"reviewed_at" timestamp with time zone,
	"review_notes" text,
	"applied_by_user_id" uuid,
	"applied_at" timestamp with time zone,
	"applied_snapshot" jsonb,
	"retain_until" timestamp with time zone NOT NULL,
	"generated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_suggestions_confidence_range" CHECK ("ai_suggestions"."confidence_score" is null or ("ai_suggestions"."confidence_score" >= 0 and "ai_suggestions"."confidence_score" <= 1)),
	CONSTRAINT "ai_suggestions_review_requires_timestamp" CHECK ("ai_suggestions"."review_status" not in ('APPROVED', 'REJECTED') or "ai_suggestions"."reviewed_at" is not null),
	CONSTRAINT "ai_suggestions_applied_requires_review" CHECK ("ai_suggestions"."review_status" <> 'APPLIED' or ("ai_suggestions"."reviewed_at" is not null and "ai_suggestions"."applied_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "ai_suggestions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ai_suggestion_events" ADD CONSTRAINT "ai_suggestion_events_suggestion_id_ai_suggestions_id_fk" FOREIGN KEY ("suggestion_id") REFERENCES "public"."ai_suggestions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_suggestion_events" ADD CONSTRAINT "ai_suggestion_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_suggestion_events" ADD CONSTRAINT "ai_suggestion_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_applied_by_user_id_users_id_fk" FOREIGN KEY ("applied_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_suggestion_events_suggestion_created_idx" ON "ai_suggestion_events" USING btree ("suggestion_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_suggestion_events_org_idx" ON "ai_suggestion_events" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "ai_suggestions_org_status_idx" ON "ai_suggestions" USING btree ("organization_id","review_status","created_at");--> statement-breakpoint
CREATE INDEX "ai_suggestions_org_entity_idx" ON "ai_suggestions" USING btree ("organization_id","target_entity_type","target_entity_id");--> statement-breakpoint
CREATE INDEX "ai_suggestions_retain_until_idx" ON "ai_suggestions" USING btree ("retain_until");--> statement-breakpoint
REVOKE ALL ON TABLE
  public.ai_suggestions, public.ai_suggestion_events
FROM PUBLIC;--> statement-breakpoint
GRANT SELECT ON public.ai_suggestions, public.ai_suggestion_events
  TO supplyhub_tenant;--> statement-breakpoint
CREATE POLICY ai_suggestions_read ON public.ai_suggestions FOR SELECT TO supplyhub_tenant
  USING (supplyhub_auth.is_member(organization_id));--> statement-breakpoint
CREATE POLICY ai_suggestion_events_read ON public.ai_suggestion_events FOR SELECT TO supplyhub_tenant
  USING (supplyhub_auth.is_member(organization_id));--> statement-breakpoint
CREATE FUNCTION supplyhub_auth.guard_ai_suggestion_events_immutability()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Eventos de governança de IA são imutáveis.';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF current_setting('supplyhub.audit_retention_purge', true) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'Eventos de governança de IA não podem ser excluídos sem expurgo autorizado.';
    END IF;
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION supplyhub_auth.guard_ai_suggestion_events_immutability() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER ai_suggestion_events_immutability_guard
BEFORE UPDATE OR DELETE ON public.ai_suggestion_events
FOR EACH ROW EXECUTE FUNCTION supplyhub_auth.guard_ai_suggestion_events_immutability();