ALTER TABLE "outbox_events" ADD COLUMN "idempotency_key" varchar(256);--> statement-breakpoint
ALTER TABLE "outbox_events" ADD COLUMN "correlation_id" varchar(64) DEFAULT 'legacy' NOT NULL;--> statement-breakpoint
ALTER TABLE "outbox_events" ADD COLUMN "max_attempts" integer DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE "outbox_events" ADD COLUMN "locked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "outbox_events" ADD COLUMN "locked_by" varchar(120);--> statement-breakpoint
ALTER TABLE "outbox_events" ADD COLUMN "last_attempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "outbox_events" ADD COLUMN "last_duration_ms" integer;--> statement-breakpoint
ALTER TABLE "outbox_events" ADD COLUMN "dead_lettered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "outbox_events" ADD COLUMN "requeued_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "outbox_events_idempotency_uq" ON "outbox_events" USING btree ("type","aggregate_id","channel","idempotency_key") WHERE "outbox_events"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "outbox_events_correlation_idx" ON "outbox_events" USING btree ("correlation_id");--> statement-breakpoint
CREATE INDEX "outbox_events_aggregate_idx" ON "outbox_events" USING btree ("aggregate_type","aggregate_id");--> statement-breakpoint
CREATE INDEX "outbox_events_failed_idx" ON "outbox_events" USING btree ("status","dead_lettered_at");