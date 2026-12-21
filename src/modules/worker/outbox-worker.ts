import { randomUUID } from "node:crypto";
import {
  normalizeCorrelationId,
  resolveCorrelationId,
  runWithCorrelationId,
} from "@/modules/audit";
import {
  createStructuredLogger,
  createWorkerRunMetrics,
  recordWorkerJobMetric,
  sanitizeOperationalError,
  type StructuredLogger,
  type WorkerRunMetrics,
} from "@/modules/observability";
import type {
  OutboxRow,
  OutboxSettlement,
  OutboxStore,
} from "@/modules/notifications/outbox";

export class OutboxJobTimeoutError extends Error {
  constructor(readonly timeoutMs: number) {
    super(`Tempo limite excedido (${timeoutMs}ms) ao processar o job.`);
    this.name = "OutboxJobTimeoutError";
  }
}

export class NonRetryableJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NonRetryableJobError";
  }
}

export type OutboxJobContext = {
  signal: AbortSignal;
  correlationId: string;
  attempt: number;
};

export type OutboxJobHandler<TResult = unknown> = (
  row: OutboxRow,
  context: OutboxJobContext,
) => Promise<TResult>;

export type OutboxJobResult<TResult = unknown> = {
  id: string;
  type: string;
  correlationId: string;
  status: OutboxSettlement["status"] | "LEASE_LOST";
  attempt: number;
  durationMs: number;
  lagMs: number;
  timedOut?: boolean;
  output?: TResult;
};

export type OutboxWorkerOptions = {
  workerId?: string;
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  leaseMs?: number;
  jobTimeoutMs?: number;
  clock?: () => Date;
  logger?: StructuredLogger;
  onDeadLetter?: (info: {
    row: OutboxRow;
    reason: string;
    correlationId: string;
    durationMs: number;
  }) => Promise<void>;
  formatError?: (error: unknown) => string;
};

export class OutboxWorker<TResult = unknown> {
  private readonly workerId: string;
  private readonly maxAttempts: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly leaseMs: number;
  private readonly jobTimeoutMs: number;
  private readonly clock: () => Date;
  private readonly logger: StructuredLogger;
  private readonly supportedTypes: string[];

  constructor(
    private readonly store: OutboxStore,
    private readonly handlers: Record<string, OutboxJobHandler<TResult>>,
    private readonly options: OutboxWorkerOptions = {},
  ) {
    this.supportedTypes = Object.keys(handlers);
    if (!this.supportedTypes.length) {
      throw new Error("Ao menos um handler de job deve ser registrado.");
    }
    this.workerId =
      options.workerId ?? `outbox-worker-${randomUUID().slice(0, 8)}`;
    this.maxAttempts = options.maxAttempts ?? 5;
    this.baseDelayMs = options.baseDelayMs ?? 30_000;
    this.maxDelayMs = options.maxDelayMs ?? 60 * 60_000;
    this.leaseMs = options.leaseMs ?? 5 * 60_000;
    this.jobTimeoutMs = options.jobTimeoutMs ?? 30_000;
    this.clock = options.clock ?? (() => new Date());
    this.logger =
      options.logger ??
      createStructuredLogger({ component: "outbox-worker", clock: this.clock });

    if (
      !Number.isSafeInteger(this.maxAttempts) ||
      this.maxAttempts < 1 ||
      !Number.isSafeInteger(this.baseDelayMs) ||
      this.baseDelayMs < 1 ||
      !Number.isSafeInteger(this.maxDelayMs) ||
      this.maxDelayMs < this.baseDelayMs ||
      !Number.isSafeInteger(this.leaseMs) ||
      this.leaseMs < 1 ||
      !Number.isSafeInteger(this.jobTimeoutMs) ||
      this.jobTimeoutMs < 1
    ) {
      throw new Error("Configuração de retentativas inválida.");
    }
  }

  async processBatch(limit = 10): Promise<{
    results: OutboxJobResult<TResult>[];
    metrics: WorkerRunMetrics;
  }> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 20) {
      throw new Error("Tamanho do lote inválido.");
    }
    const now = this.clock();
    const rows = await this.store.claimDue(
      now,
      new Date(now.getTime() + this.leaseMs),
      limit,
      { supportedTypes: this.supportedTypes, workerId: this.workerId },
    );
    const metrics = createWorkerRunMetrics();
    const results = await Promise.all(
      rows.map((row) => this.processRow(row, metrics)),
    );
    if (results.length > 0) {
      this.logger.info("worker.batch.completed", {
        workerId: this.workerId,
        claimed: metrics.claimed,
        succeeded: metrics.succeeded,
        retried: metrics.retried,
        failed: metrics.failed,
        timedOut: metrics.timedOut,
        leaseLost: metrics.leaseLost,
      });
    }
    return { results, metrics };
  }

  private async runWithTimeout(
    handler: OutboxJobHandler<TResult>,
    row: OutboxRow,
    correlationId: string,
  ): Promise<TResult> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        handler(row, {
          signal: controller.signal,
          correlationId,
          attempt: row.attempts,
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new OutboxJobTimeoutError(this.jobTimeoutMs));
          }, this.jobTimeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async processRow(
    row: OutboxRow,
    metrics: WorkerRunMetrics,
  ): Promise<OutboxJobResult<TResult>> {
    const correlationId =
      normalizeCorrelationId(row.correlationId) ?? resolveCorrelationId();
    const startedAt = this.clock();
    const lagMs = Math.max(0, startedAt.getTime() - row.createdAt.getTime());
    const effectiveMaxAttempts = Math.min(
      this.maxAttempts,
      row.maxAttempts > 0 ? row.maxAttempts : this.maxAttempts,
    );

    return runWithCorrelationId(correlationId, async () => {
      let settlement: OutboxSettlement;
      let output: TResult | undefined;
      let timedOut = false;

      try {
        const handler = this.handlers[row.type];
        if (!handler) {
          throw new NonRetryableJobError(
            `Tipo de job não suportado: ${row.type}.`,
          );
        }
        if (row.attempts > effectiveMaxAttempts) {
          throw new NonRetryableJobError("Limite de tentativas excedido.");
        }
        output = await this.runWithTimeout(handler, row, correlationId);
        const finishedAt = this.clock();
        const durationMs = Math.max(
          0,
          finishedAt.getTime() - startedAt.getTime(),
        );
        settlement = {
          status: "SENT",
          processedAt: finishedAt,
          deadLetteredAt: null,
          lockedAt: null,
          lockedBy: null,
          lastDurationMs: durationMs,
          lastError: null,
        };
      } catch (error) {
        const finishedAt = this.clock();
        const durationMs = Math.max(
          0,
          finishedAt.getTime() - startedAt.getTime(),
        );
        timedOut = error instanceof OutboxJobTimeoutError;
        const lastError = this.options.formatError
          ? sanitizeOperationalError(this.options.formatError(error))
          : timedOut
            ? sanitizeOperationalError(error)
            : error instanceof NonRetryableJobError
              ? sanitizeOperationalError(error)
              : "Não foi possível processar o job.";

        if (timedOut) {
          this.logger.warn(
            "worker.job.timed_out",
            {
              workerId: this.workerId,
              jobId: row.id,
              type: row.type,
              aggregateType: row.aggregateType,
              aggregateId: row.aggregateId,
              attempt: row.attempts,
              timeoutMs: this.jobTimeoutMs,
              durationMs,
            },
            correlationId,
          );
        }

        const isTerminal =
          error instanceof NonRetryableJobError ||
          row.attempts >= effectiveMaxAttempts;

        if (isTerminal) {
          settlement = {
            status: "FAILED",
            processedAt: finishedAt,
            deadLetteredAt: finishedAt,
            lockedAt: null,
            lockedBy: null,
            lastDurationMs: durationMs,
            lastError,
          };
        } else {
          const delayMs = Math.min(
            this.baseDelayMs * 2 ** (row.attempts - 1),
            this.maxDelayMs,
          );
          settlement = {
            status: "PENDING",
            availableAt: new Date(finishedAt.getTime() + delayMs),
            lockedAt: null,
            lockedBy: null,
            lastDurationMs: durationMs,
            lastError,
          };
        }
      }

      const durationMs = settlement.lastDurationMs ?? 0;
      const settled = await this.store.settle(
        row.id,
        row.attempts,
        settlement,
        {
          lockedBy: row.lockedBy,
        },
      );
      if (!settled) {
        recordWorkerJobMetric(metrics, {
          type: row.type,
          outcome: "LEASE_LOST",
          timedOut,
          lagMs,
          durationMs,
        });
        this.logger.warn(
          "worker.job.lease_lost",
          {
            workerId: this.workerId,
            jobId: row.id,
            type: row.type,
            attempt: row.attempts,
            durationMs,
          },
          correlationId,
        );
        return {
          id: row.id,
          type: row.type,
          correlationId,
          status: "LEASE_LOST",
          attempt: row.attempts,
          durationMs,
          lagMs,
          timedOut,
        };
      }

      recordWorkerJobMetric(metrics, {
        type: row.type,
        outcome: settlement.status,
        timedOut,
        lagMs,
        durationMs,
      });

      if (settlement.status === "SENT") {
        this.logger.info(
          "worker.job.succeeded",
          {
            workerId: this.workerId,
            jobId: row.id,
            type: row.type,
            aggregateType: row.aggregateType,
            aggregateId: row.aggregateId,
            channel: row.channel,
            attempt: row.attempts,
            lagMs,
            durationMs,
          },
          correlationId,
        );
      } else if (settlement.status === "PENDING") {
        this.logger.warn(
          "worker.job.retry_scheduled",
          {
            workerId: this.workerId,
            jobId: row.id,
            type: row.type,
            aggregateType: row.aggregateType,
            aggregateId: row.aggregateId,
            channel: row.channel,
            attempt: row.attempts,
            maxAttempts: effectiveMaxAttempts,
            nextAvailableAt: settlement.availableAt.toISOString(),
            lagMs,
            durationMs,
            reason: settlement.lastError,
          },
          correlationId,
        );
      } else {
        this.logger.error(
          "worker.job.dead_lettered",
          {
            workerId: this.workerId,
            jobId: row.id,
            type: row.type,
            aggregateType: row.aggregateType,
            aggregateId: row.aggregateId,
            channel: row.channel,
            attempt: row.attempts,
            maxAttempts: effectiveMaxAttempts,
            lagMs,
            durationMs,
            reason: settlement.lastError,
          },
          correlationId,
        );
        if (this.options.onDeadLetter) {
          try {
            await this.options.onDeadLetter({
              row,
              reason: settlement.lastError,
              correlationId,
              durationMs,
            });
          } catch (hookError) {
            this.logger.error(
              "worker.dead_letter_hook.failed",
              {
                workerId: this.workerId,
                jobId: row.id,
                reason: sanitizeOperationalError(hookError),
              },
              correlationId,
            );
          }
        }
      }

      return {
        id: row.id,
        type: row.type,
        correlationId,
        status: settlement.status,
        attempt: row.attempts,
        durationMs,
        lagMs,
        timedOut,
        output,
      };
    });
  }
}
