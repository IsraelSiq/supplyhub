CREATE TYPE "public"."audit_outcome" AS ENUM('SUCCESS', 'FAILURE', 'DENIED');--> statement-breakpoint
CREATE TYPE "public"."audit_source" AS ENUM('API', 'ADMIN', 'AUTH', 'SYSTEM', 'MAGIC_LINK', 'WORKER');--> statement-breakpoint
ALTER TABLE "supplyhub_auth"."auth_sessions" ADD COLUMN "revoked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "supplyhub_auth"."auth_sessions" ADD COLUMN "revoked_reason" varchar(40);--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN "schema_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN "correlation_id" varchar(64) DEFAULT 'legacy' NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN "outcome" "audit_outcome" DEFAULT 'SUCCESS' NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN "source" "audit_source" DEFAULT 'API' NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN "retain_until" timestamp with time zone DEFAULT now() + interval '365 days' NOT NULL;--> statement-breakpoint
UPDATE "audit_logs" SET "outcome" = 'DENIED', "source" = 'MAGIC_LINK' WHERE "action" = 'magic_token.rejected';--> statement-breakpoint
UPDATE "audit_logs" SET "source" = 'MAGIC_LINK' WHERE "action" = 'magic_token.verified';--> statement-breakpoint
UPDATE "audit_logs" SET "source" = 'SYSTEM' WHERE "action" IN ('magic_token.issued', 'magic_token.revoked');--> statement-breakpoint
UPDATE "audit_logs" SET "source" = 'ADMIN' WHERE "action" LIKE 'organization.%';--> statement-breakpoint
CREATE INDEX "audit_logs_correlation_idx" ON "audit_logs" USING btree ("correlation_id");--> statement-breakpoint
CREATE INDEX "audit_logs_retain_until_idx" ON "audit_logs" USING btree ("retain_until");--> statement-breakpoint
REVOKE ALL ON TABLE "audit_logs" FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON TABLE "audit_logs" FROM supplyhub_tenant;--> statement-breakpoint
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY audit_logs_privileged_access ON "audit_logs"
FOR ALL
USING (current_user <> 'supplyhub_tenant')
WITH CHECK (current_user <> 'supplyhub_tenant');--> statement-breakpoint
CREATE FUNCTION supplyhub_auth.guard_audit_log_immutability() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Registros de auditoria são imutáveis.';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.retain_until > now() AND current_setting('supplyhub.audit_retention_purge', true) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'Registros de auditoria não podem ser excluídos antes do fim da retenção.';
    END IF;
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER audit_logs_immutability_guard
BEFORE UPDATE OR DELETE ON "audit_logs"
FOR EACH ROW EXECUTE FUNCTION supplyhub_auth.guard_audit_log_immutability();