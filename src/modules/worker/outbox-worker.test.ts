import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { getCurrentCorrelationId } from "@/modules/audit";
import type { OutboxRow, OutboxStore } from "@/modules/notifications/outbox";
import {
  createStructuredLogger,
  type StructuredLogEntry,
} from "@/modules/observability";
import { NonRetryableJobError, OutboxWorker } from "./outbox-worker";

function createMemoryStore(clock: () => Date) {
  const rows: OutboxRow[] = [];
  const store: OutboxStore = {
    async enqueue(event, idempotencyKey) {
      const key = idempotencyKey ?? event.idempotencyKey ?? null;
      const existing =
        key &&
        rows.find(
          (row) =>
            row.type === event.type &&
            row.aggregateId === event.aggregateId &&
            row.channel === (event.channel ?? null) &&
            row.idempotencyKey === key,
        );
      if (existing) return existing;
      const row: OutboxRow = {
        id: randomUUID(),
        type: event.type,
        aggregateType: event.aggregateType,
        aggregateId: event.aggregateId,
        channel: event.channel ?? null,
        idempotencyKey: key,
        correlationId: event.correlationId ?? "corr-default-1234",
        payload: event.payload,
        status: event.status ?? "PENDING",
        attempts: event.attempts ?? 0,
        maxAttempts: event.maxAttempts ?? 5,
        availableAt: event.availableAt ?? clock(),
        lockedAt: null,
        lockedBy: null,
        lastAttemptAt: null,
        lastDurationMs: null,
        processedAt: null,
        deadLetteredAt: null,
        requeuedAt: null,
        lastError: null,
        createdAt: event.createdAt ?? clock(),
      };
      rows.push(row);
      return row;
    },
    async claimDue(now, leaseUntil, limit, options) {
      const types = options?.supportedTypes;
      const due = rows
        .filter(
          (row) =>
            (!types || types.includes(row.type)) &&
            (row.status === "PENDING" || row.status === "PROCESSING") &&
            row.availableAt <= now,
        )
        .slice(0, limit);
      return due.map((row) => {
        Object.assign(row, {
          status: "PROCESSING",
          attempts: row.attempts + 1,
          availableAt: leaseUntil,
          lockedAt: now,
          lockedBy: options?.workerId ?? null,
          lastAttemptAt: now,
        });
        return { ...row };
      });
    },
    async settle(id, attempt, result) {
      const row = rows.find(
        (candidate) =>
          candidate.id === id &&
          candidate.status === "PROCESSING" &&
          candidate.attempts === attempt,
      );
      if (!row) return false;
      Object.assign(row, result, { lockedAt: null, lockedBy: null });
      return true;
    },
  };
  return { store, rows };
}

describe("OutboxWorker", () => {
  it("handles timeout with retry/backoff and recovers on the subsequent attempt", async () => {
    let now = new Date("2026-07-01T12:00:00.000Z");
    const clock = () => now;
    const { store, rows } = createMemoryStore(clock);
    const logs: StructuredLogEntry[] = [];
    const logger = createStructuredLogger({
      component: "outbox-worker",
      clock,
      sink: (entry) => logs.push(entry),
    });

    await store.enqueue({
      type: "CATALOG_SYNC",
      aggregateType: "catalog_import",
      aggregateId: randomUUID(),
      correlationId: "corr-timeout-0001",
      idempotencyKey: "sync-job-1",
      payload: { batch: 1 },
      maxAttempts: 3,
    });

    // Deduplicates duplicate enqueue by idempotencyKey
    await store.enqueue({
      type: "CATALOG_SYNC",
      aggregateType: "catalog_import",
      aggregateId: rows[0].aggregateId,
      correlationId: "corr-timeout-0001",
      idempotencyKey: "sync-job-1",
      payload: { batch: 1 },
      maxAttempts: 3,
    });
    expect(rows).toHaveLength(1);

    let callCount = 0;
    let seenCorrelationId: string | undefined;
    const worker = new OutboxWorker(
      store,
      {
        CATALOG_SYNC: async (_row, context) => {
          callCount += 1;
          seenCorrelationId = getCurrentCorrelationId();
          if (callCount === 1) {
            await new Promise((_resolve, reject) => {
              context.signal.addEventListener("abort", () =>
                reject(new Error("aborted")),
              );
            });
          }
          return { synced: true };
        },
      },
      {
        clock,
        logger,
        jobTimeoutMs: 25,
        baseDelayMs: 500,
        maxAttempts: 3,
      },
    );

    const first = await worker.processBatch(10);
    expect(first.results).toHaveLength(1);
    expect(first.results[0]).toMatchObject({
      status: "PENDING",
      timedOut: true,
      correlationId: "corr-timeout-0001",
    });
    expect(first.metrics).toMatchObject({
      claimed: 1,
      retried: 1,
      timedOut: 1,
      succeeded: 0,
      failed: 0,
    });
    expect(seenCorrelationId).toBe("corr-timeout-0001");
    expect(rows[0].status).toBe("PENDING");
    expect(rows[0].availableAt.getTime()).toBe(now.getTime() + 500);
    expect(logs.some((log) => log.event === "worker.job.timed_out")).toBe(true);

    // Advance past backoff and recover
    now = new Date(now.getTime() + 500);
    const second = await worker.processBatch(10);
    expect(second.results[0]).toMatchObject({
      status: "SENT",
      attempt: 2,
      correlationId: "corr-timeout-0001",
    });
    expect(second.metrics.byType.CATALOG_SYNC).toMatchObject({
      claimed: 1,
      succeeded: 1,
      retried: 0,
      failed: 0,
    });
    expect(rows[0].status).toBe("SENT");
    expect(rows[0].lastError).toBeNull();
  });

  it("dead-letters non-retryable jobs immediately and calls onDeadLetter with correlationId", async () => {
    const now = new Date("2026-07-01T12:00:00.000Z");
    const clock = () => now;
    const { store, rows } = createMemoryStore(clock);
    const onDeadLetter = vi.fn(async () => {});
    const logs: StructuredLogEntry[] = [];
    const logger = createStructuredLogger({
      component: "outbox-worker",
      clock,
      sink: (entry) => logs.push(entry),
    });

    await store.enqueue({
      type: "RFQ_INVITE_SENT",
      aggregateType: "rfq_invite",
      aggregateId: randomUUID(),
      channel: "EMAIL",
      correlationId: "corr-dlq-0002",
      payload: {},
      maxAttempts: 5,
    });

    const worker = new OutboxWorker(
      store,
      {
        RFQ_INVITE_SENT: async () => {
          throw new NonRetryableJobError("Destinatário inválido.");
        },
      },
      { clock, logger, onDeadLetter },
    );

    const run = await worker.processBatch(5);
    expect(run.results[0]).toMatchObject({
      status: "FAILED",
      attempt: 1,
      correlationId: "corr-dlq-0002",
    });
    expect(rows[0].status).toBe("FAILED");
    expect(rows[0].deadLetteredAt).toEqual(now);
    expect(onDeadLetter).toHaveBeenCalledTimes(1);
    expect(onDeadLetter).toHaveBeenCalledWith(
      expect.objectContaining({
        correlationId: "corr-dlq-0002",
        reason: "Destinatário inválido.",
      }),
    );
    expect(
      logs.find((entry) => entry.event === "worker.job.dead_lettered"),
    ).toMatchObject({
      level: "error",
      correlationId: "corr-dlq-0002",
    });
  });

  it("reports LEASE_LOST when another worker took over the row before settlement", async () => {
    const now = new Date("2026-07-01T12:00:00.000Z");
    const { store, rows } = createMemoryStore(() => now);
    await store.enqueue({
      type: "CATALOG_SYNC",
      aggregateType: "catalog_import",
      aggregateId: randomUUID(),
      correlationId: "corr-lease-0003",
      payload: {},
    });

    const worker = new OutboxWorker(
      store,
      {
        CATALOG_SYNC: async () => {
          rows[0].attempts += 1;
          return "done";
        },
      },
      {
        clock: () => now,
        logger: createStructuredLogger({ component: "t", sink: () => {} }),
      },
    );

    const run = await worker.processBatch(5);
    expect(run.results[0].status).toBe("LEASE_LOST");
    expect(run.metrics.leaseLost).toBe(1);
  });
});
