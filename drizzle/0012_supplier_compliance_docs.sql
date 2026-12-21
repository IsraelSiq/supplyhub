ALTER TABLE "organization_documents" ADD COLUMN "storage_object_id" uuid;--> statement-breakpoint
ALTER TABLE "organization_documents" ADD COLUMN "review_reason" text;--> statement-breakpoint
ALTER TABLE "organization_documents" ADD COLUMN "replaces_document_id" uuid;--> statement-breakpoint
ALTER TABLE "organization_documents" ADD COLUMN "superseded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "organization_documents" ADD COLUMN "retain_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "organization_documents" ADD CONSTRAINT "organization_documents_storage_object_fk" FOREIGN KEY ("storage_object_id") REFERENCES "public"."private_storage_objects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_documents" ADD CONSTRAINT "organization_documents_replaces_document_fk" FOREIGN KEY ("replaces_document_id") REFERENCES "public"."organization_documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "organization_documents_current_supplier_type_uq" ON "organization_documents" USING btree ("organization_id","type") WHERE "organization_documents"."superseded_at" is null and "organization_documents"."retain_until" is not null;--> statement-breakpoint
CREATE INDEX "organization_documents_supplier_expiry_idx" ON "organization_documents" USING btree ("valid_until") WHERE "organization_documents"."superseded_at" is null and "organization_documents"."storage_object_id" is not null;--> statement-breakpoint
GRANT SELECT (review_reason, replaces_document_id, superseded_at, retain_until)
  ON organization_documents TO supplyhub_tenant;--> statement-breakpoint
ALTER POLICY organization_documents_read ON organization_documents USING (
  supplyhub_auth.is_member(organization_id)
  AND (
    retain_until IS NULL
    OR (supplyhub_auth.is_member(organization_id, true) AND EXISTS (
      SELECT 1 FROM public.organizations AS org
      WHERE org.id = organization_documents.organization_id
        AND org.is_supplier AND org.anonymized_at IS NULL
    ))
  )
);--> statement-breakpoint
ALTER POLICY private_storage_objects_read ON private_storage_objects USING (
  supplyhub_auth.is_member(organization_id)
  AND entity_type <> 'lgpd_export'
  AND (
    entity_type <> 'supplier_compliance_document'
    OR (supplyhub_auth.is_member(organization_id, true) AND EXISTS (
      SELECT 1 FROM public.organizations AS org
      WHERE org.id = private_storage_objects.organization_id
        AND org.is_supplier AND org.anonymized_at IS NULL
    ))
  )
);