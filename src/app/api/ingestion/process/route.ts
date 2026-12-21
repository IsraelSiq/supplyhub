import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import {
  resolveCorrelationId,
  runWithCorrelationId,
  withCorrelationHeader,
} from "@/modules/audit";
import { processCatalogIngestionBatch } from "@/modules/ingestion";
import {
  createStructuredLogger,
  sanitizeOperationalError,
} from "@/modules/observability";
import { rateLimit } from "@/modules/platform/rate-limit";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

export async function POST(request: Request) {
  const correlationId = resolveCorrelationId(request);
  return runWithCorrelationId(correlationId, async () => {
    const env = process.env;
    if (
      !env.DATABASE_URL ||
      !env.NOTIFICATIONS_PROCESS_SECRET ||
      env.NOTIFICATIONS_PROCESS_SECRET.length < 32
    ) {
      return withCorrelationHeader(
        NextResponse.json(
          { error: "not_configured" },
          { status: 503, headers },
        ),
        correlationId,
      );
    }
    if (
      !timingSafeEqual(
        digest(request.headers.get("authorization") ?? ""),
        digest(`Bearer ${env.NOTIFICATIONS_PROCESS_SECRET}`),
      )
    ) {
      return withCorrelationHeader(
        NextResponse.json({ error: "unauthorized" }, { status: 401, headers }),
        correlationId,
      );
    }

    return rateLimit("POST /api/ingestion/process", request, async () => {
      try {
        const db = getDb();
        const batch = await processCatalogIngestionBatch(db);
        return withCorrelationHeader(
          NextResponse.json(
            {
              results: batch.results.map((r) => ({
                id: r.id,
                type: r.type,
                status: r.status,
                attempt: r.attempt,
                durationMs: r.durationMs,
                jobId: r.output?.id ?? null,
                jobStatus: r.output?.status ?? null,
              })),
              metrics: batch.metrics,
            },
            { headers },
          ),
          correlationId,
        );
      } catch (error) {
        createStructuredLogger({ component: "catalog-ingestion-worker" }).error(
          "worker.endpoint.failed",
          { reason: sanitizeOperationalError(error) },
          correlationId,
        );
        return withCorrelationHeader(
          NextResponse.json({ error: "unavailable" }, { status: 503, headers }),
          correlationId,
        );
      }
    });
  });
}
