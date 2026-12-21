CREATE TABLE "rfq_negotiation_attachments" (
	"object_id" uuid PRIMARY KEY NOT NULL,
	"invite_id" uuid NOT NULL,
	"event_id" uuid
);
--> statement-breakpoint
ALTER TABLE "rfq_negotiation_attachments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "rfq_negotiation_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invite_id" uuid NOT NULL,
	"actor_organization_id" uuid NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"message" text,
	"terms" jsonb,
	"version" integer,
	"valid_until" timestamp with time zone,
	"proposal_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rfq_negotiation_event_scope_uq" UNIQUE("invite_id","id"),
	CONSTRAINT "rfq_negotiation_version_uq" UNIQUE("invite_id","version"),
	CONSTRAINT "rfq_negotiation_decision_uq" UNIQUE("proposal_id"),
	CONSTRAINT "rfq_negotiation_event_shape" CHECK ((
        ("rfq_negotiation_events"."kind" = 'MESSAGE' AND "rfq_negotiation_events"."message" IS NOT NULL AND "rfq_negotiation_events"."terms" IS NULL
          AND "rfq_negotiation_events"."version" IS NULL AND "rfq_negotiation_events"."valid_until" IS NULL AND "rfq_negotiation_events"."proposal_id" IS NULL)
        OR ("rfq_negotiation_events"."kind" = 'PROPOSAL' AND "rfq_negotiation_events"."message" IS NULL AND "rfq_negotiation_events"."terms" IS NOT NULL
          AND "rfq_negotiation_events"."version" IS NOT NULL AND "rfq_negotiation_events"."version" > 0
          AND "rfq_negotiation_events"."valid_until" IS NOT NULL AND "rfq_negotiation_events"."valid_until" > "rfq_negotiation_events"."created_at" AND "rfq_negotiation_events"."proposal_id" IS NULL)
        OR ("rfq_negotiation_events"."kind" IN ('ACCEPTED', 'REJECTED') AND "rfq_negotiation_events"."message" IS NULL AND "rfq_negotiation_events"."terms" IS NULL
          AND "rfq_negotiation_events"."version" IS NULL AND "rfq_negotiation_events"."valid_until" IS NULL AND "rfq_negotiation_events"."proposal_id" IS NOT NULL)
      ))
);
--> statement-breakpoint
ALTER TABLE "rfq_negotiation_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rfq_negotiation_attachments" ADD CONSTRAINT "rfq_negotiation_attachment_object_fk" FOREIGN KEY ("object_id") REFERENCES "public"."private_storage_objects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfq_negotiation_attachments" ADD CONSTRAINT "rfq_negotiation_attachments_invite_id_rfq_invites_id_fk" FOREIGN KEY ("invite_id") REFERENCES "public"."rfq_invites"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfq_negotiation_attachments" ADD CONSTRAINT "rfq_negotiation_attachment_scope_fk" FOREIGN KEY ("invite_id","event_id") REFERENCES "public"."rfq_negotiation_events"("invite_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfq_negotiation_events" ADD CONSTRAINT "rfq_negotiation_events_invite_id_rfq_invites_id_fk" FOREIGN KEY ("invite_id") REFERENCES "public"."rfq_invites"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfq_negotiation_events" ADD CONSTRAINT "rfq_negotiation_actor_org_fk" FOREIGN KEY ("actor_organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfq_negotiation_events" ADD CONSTRAINT "rfq_negotiation_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfq_negotiation_events" ADD CONSTRAINT "rfq_negotiation_decision_scope_fk" FOREIGN KEY ("invite_id","proposal_id") REFERENCES "public"."rfq_negotiation_events"("invite_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rfq_negotiation_attachments_invite_idx" ON "rfq_negotiation_attachments" USING btree ("invite_id");--> statement-breakpoint
CREATE INDEX "rfq_negotiation_chronology_idx" ON "rfq_negotiation_events" USING btree ("invite_id","created_at","id");
--> statement-breakpoint
CREATE FUNCTION supplyhub_auth.can_read_rfq_negotiation(target uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT FROM public.rfq_invites AS i
    JOIN public.rfqs AS r ON r.id = i.rfq_id
    JOIN public.organizations AS actor ON actor.id = supplyhub_auth.organization_id()
    JOIN public.memberships AS m ON m.organization_id = actor.id
      AND m.user_id = supplyhub_auth.user_id()
    JOIN public.users AS u ON u.id = m.user_id
    WHERE i.id = target
      AND i.status IN ('PENDING', 'VIEWED', 'RESPONDED')
      AND actor.status <> 'SUSPENDED' AND u.anonymized_at IS NULL
      AND (
        (r.buyer_organization_id = actor.id AND actor.is_buyer AND m.role IN ('OWNER', 'ADMIN', 'BUYER_AGENT'))
        OR (i.supplier_organization_id = actor.id AND actor.is_supplier AND m.role IN ('OWNER', 'ADMIN', 'SALES_AGENT'))
      )
  )
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION supplyhub_auth.can_read_rfq_negotiation(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION supplyhub_auth.can_read_rfq_negotiation(uuid) TO supplyhub_tenant;
--> statement-breakpoint
GRANT SELECT ON rfq_negotiation_events, rfq_negotiation_attachments TO supplyhub_tenant;
--> statement-breakpoint
CREATE POLICY rfq_negotiation_events_read ON rfq_negotiation_events FOR SELECT TO supplyhub_tenant
USING (supplyhub_auth.can_read_rfq_negotiation(invite_id));
--> statement-breakpoint
CREATE POLICY rfq_negotiation_attachments_read ON rfq_negotiation_attachments FOR SELECT TO supplyhub_tenant
USING (supplyhub_auth.can_read_rfq_negotiation(invite_id));
--> statement-breakpoint
ALTER POLICY private_storage_objects_read ON private_storage_objects USING (
  (
    entity_type NOT IN ('lgpd_export', 'rfq_negotiation')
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
);
--> statement-breakpoint
CREATE FUNCTION supplyhub_auth.guard_rfq_negotiation_history()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Histórico de negociação imutável.';
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION supplyhub_auth.guard_rfq_negotiation_history() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER rfq_negotiation_history_guard BEFORE UPDATE OR DELETE ON rfq_negotiation_events
FOR EACH ROW EXECUTE FUNCTION supplyhub_auth.guard_rfq_negotiation_history();
--> statement-breakpoint
CREATE TRIGGER rfq_negotiation_attachment_guard BEFORE UPDATE OR DELETE ON rfq_negotiation_attachments
FOR EACH ROW EXECUTE FUNCTION supplyhub_auth.guard_rfq_negotiation_history();