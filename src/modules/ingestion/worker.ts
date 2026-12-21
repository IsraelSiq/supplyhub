import { z } from "zod";
import type { Database } from "@/db";
import { recordAuditEvent } from "@/modules/audit";
import { AuthError } from "@/modules/auth-orgs/errors";
import { createDrizzleOutboxStore } from "@/modules/notifications/outbox";
import {
  createStructuredLogger,
  type StructuredLogger,
  type WorkerRunMetrics,
} from "@/modules/observability";
import {
  NonRetryableJobError,
  OutboxWorker,
  type OutboxJobResult,
} from "@/modules/worker";
import {
  CATALOG_INGESTION_JOB_TYPE,
  executeCatalogIngestionJob,
  IngestionError,
  type IngestionJobRecord,
} from "./pipeline";
import { XlsxError } from "./xlsx";

const ingestionPayloadSchema = z.object({
  jobId: z.string().uuid(),
});

export async function processCatalogIngestionBatch(
  db: Database,
  options: {
    limit?: number;
    workerId?: string;
    jobTimeoutMs?: number;
    logger?: StructuredLogger;
  } = {},
): Promise<{
  results: OutboxJobResult<IngestionJobRecord>[];
  metrics: WorkerRunMetrics;
}> {
  const logger =
    options.logger ??
    createStructuredLogger({ component: "catalog-ingestion-worker" });

  const worker = new OutboxWorker<IngestionJobRecord>(
    createDrizzleOutboxStore(db),
    {
      [CATALOG_INGESTION_JOB_TYPE]: async (row, context) => {
        const parsed = ingestionPayloadSchema.safeParse(row.payload);
        if (!parsed.success) {
          throw new NonRetryableJobError(
            "Payload de job de ingestão inválido.",
          );
        }
        try {
          return await executeCatalogIngestionJob(db, parsed.data.jobId, {
            correlationId: context.correlationId,
            logger,
            signal: context.signal,
          });
        } catch (error) {
          if (
            error instanceof IngestionError ||
            error instanceof XlsxError ||
            error instanceof AuthError
          ) {
            throw new NonRetryableJobError(error.message);
          }
          throw error;
        }
      },
    },
    {
      workerId: options.workerId ?? "catalog-ingestion-worker",
      jobTimeoutMs: options.jobTimeoutMs ?? 120_000,
      logger,
      async onDeadLetter({ row, reason, correlationId }) {
        await recordAuditEvent(db, {
          action: "outbox.dead_lettered",
          entityType: "ingestion_job",
          entityId: row.aggregateId,
          outcome: "FAILURE",
          source: "WORKER",
          correlationId,
          metadata: {
            jobType: row.type,
            outboxId: row.id,
            attempts: row.attempts,
            reason,
          },
        });
      },
    },
  );

  return worker.processBatch(options.limit ?? 5);
}
