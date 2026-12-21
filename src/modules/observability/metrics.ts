import { asc, sql } from "drizzle-orm";
import type { Database } from "@/db";
import { outboxEvents } from "@/db/schema";

export type OutboxJobTypeMetrics = {
  type: string;
  pending: number;
  processing: number;
  sent: number;
  failed: number;
  retries: number;
  oldestPendingLagMs: number | null;
  avgDurationMs: number | null;
  maxDurationMs: number | null;
};

export type OutboxMetricsSnapshot = {
  total: number;
  pending: number;
  processing: number;
  sent: number;
  failed: number;
  totalRetries: number;
  oldestPendingAt: Date | null;
  oldestPendingLagMs: number | null;
  byJobType: OutboxJobTypeMetrics[];
};

export type WorkerJobTypeRunMetrics = {
  claimed: number;
  succeeded: number;
  retried: number;
  failed: number;
  timedOut: number;
  leaseLost: number;
  maxLagMs: number;
  totalDurationMs: number;
};

export type WorkerRunMetrics = {
  claimed: number;
  succeeded: number;
  retried: number;
  failed: number;
  timedOut: number;
  leaseLost: number;
  byType: Record<string, WorkerJobTypeRunMetrics>;
};

export function createWorkerRunMetrics(): WorkerRunMetrics {
  return {
    claimed: 0,
    succeeded: 0,
    retried: 0,
    failed: 0,
    timedOut: 0,
    leaseLost: 0,
    byType: {},
  };
}

export function recordWorkerJobMetric(
  metrics: WorkerRunMetrics,
  input: {
    type: string;
    outcome: "SENT" | "PENDING" | "FAILED" | "LEASE_LOST";
    timedOut?: boolean;
    lagMs: number;
    durationMs: number;
  },
) {
  const bucket = (metrics.byType[input.type] ??= {
    claimed: 0,
    succeeded: 0,
    retried: 0,
    failed: 0,
    timedOut: 0,
    leaseLost: 0,
    maxLagMs: 0,
    totalDurationMs: 0,
  });
  metrics.claimed += 1;
  bucket.claimed += 1;
  const lagMs = Math.max(0, Math.round(input.lagMs));
  const durationMs = Math.max(0, Math.round(input.durationMs));
  bucket.maxLagMs = Math.max(bucket.maxLagMs, lagMs);
  bucket.totalDurationMs += durationMs;

  if (input.timedOut) {
    metrics.timedOut += 1;
    bucket.timedOut += 1;
  }
  if (input.outcome === "SENT") {
    metrics.succeeded += 1;
    bucket.succeeded += 1;
  } else if (input.outcome === "PENDING") {
    metrics.retried += 1;
    bucket.retried += 1;
  } else if (input.outcome === "FAILED") {
    metrics.failed += 1;
    bucket.failed += 1;
  } else {
    metrics.leaseLost += 1;
    bucket.leaseLost += 1;
  }
}

export async function getOutboxMetrics(
  db: Pick<Database, "select">,
  now = new Date(),
): Promise<OutboxMetricsSnapshot> {
  const rows = await db
    .select({
      type: outboxEvents.type,
      pending: sql<number>`count(*) filter (where ${outboxEvents.status} = 'PENDING')::int`,
      processing: sql<number>`count(*) filter (where ${outboxEvents.status} = 'PROCESSING')::int`,
      sent: sql<number>`count(*) filter (where ${outboxEvents.status} = 'SENT')::int`,
      failed: sql<number>`count(*) filter (where ${outboxEvents.status} = 'FAILED')::int`,
      retries: sql<number>`coalesce(sum(greatest(${outboxEvents.attempts} - 1, 0)), 0)::int`,
      oldestPendingAt: sql<Date | null>`min(${outboxEvents.createdAt}) filter (where ${outboxEvents.status} = 'PENDING')`,
      avgDurationMs: sql<
        number | null
      >`round(avg(${outboxEvents.lastDurationMs}))::int`,
      maxDurationMs: sql<
        number | null
      >`max(${outboxEvents.lastDurationMs})::int`,
    })
    .from(outboxEvents)
    .groupBy(outboxEvents.type)
    .orderBy(asc(outboxEvents.type));

  let pending = 0;
  let processing = 0;
  let sent = 0;
  let failed = 0;
  let totalRetries = 0;
  let oldestPendingAt: Date | null = null;

  const byJobType: OutboxJobTypeMetrics[] = rows.map((row) => {
    pending += row.pending;
    processing += row.processing;
    sent += row.sent;
    failed += row.failed;
    totalRetries += row.retries;
    const rowOldest = row.oldestPendingAt
      ? new Date(row.oldestPendingAt)
      : null;
    if (
      rowOldest &&
      (!oldestPendingAt || rowOldest.getTime() < oldestPendingAt.getTime())
    ) {
      oldestPendingAt = rowOldest;
    }
    return {
      type: row.type,
      pending: row.pending,
      processing: row.processing,
      sent: row.sent,
      failed: row.failed,
      retries: row.retries,
      oldestPendingLagMs: rowOldest
        ? Math.max(0, now.getTime() - rowOldest.getTime())
        : null,
      avgDurationMs: row.avgDurationMs ?? null,
      maxDurationMs: row.maxDurationMs ?? null,
    };
  });

  const oldestDate = oldestPendingAt as Date | null;
  return {
    total: pending + processing + sent + failed,
    pending,
    processing,
    sent,
    failed,
    totalRetries,
    oldestPendingAt: oldestDate,
    oldestPendingLagMs: oldestDate
      ? Math.max(0, now.getTime() - oldestDate.getTime())
      : null,
    byJobType,
  };
}
