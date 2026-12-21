CREATE TABLE "private_storage_objects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"object_key" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_type" varchar(60) NOT NULL,
	"entity_id" uuid NOT NULL,
	"mime" varchar(40) NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" varchar(64) NOT NULL,
	"retain_until" timestamp with time zone NOT NULL,
	"scan_status" varchar(8) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "private_storage_objects_object_key_unique" UNIQUE("object_key")
);
--> statement-breakpoint
ALTER TABLE "private_storage_objects" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "private_storage_objects" ADD CONSTRAINT "private_storage_objects_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "private_storage_objects_owner_idx" ON "private_storage_objects" USING btree ("organization_id","entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "private_storage_objects_retention_idx" ON "private_storage_objects" USING btree ("retain_until");