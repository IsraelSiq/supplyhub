import { and, desc, eq } from "drizzle-orm";
import type { Database } from "@/db";
import { outboxEvents, rfqInvites, rfqs } from "@/db/schema";
import { recordAuditEvent } from "@/modules/audit";
import { AuthError } from "@/modules/auth-orgs/errors";
import {
  createStructuredLogger,
  sanitizeOperationalError,
  type StructuredLogger,
} from "@/modules/observability";

export type DeadLetterJobSummary = {
  id: string;
  type: string;
  aggregateType: string;
  aggregateId: string;
  channel: string | null;
  correlationId: string;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  lastDurationMs: number | null;
  deadLetteredAt: Date | null;
  requeuedAt: Date | null;
  createdAt: Date;
};

export async function listDeadLetterJobs(
  db: Pick<Database, "select">,
  limit = 20,
): Promise<DeadLetterJobSummary[]> {
  const safeLimit = Math.min(Math.max(Math.trunc(limit) || 20, 1), 100);
  const rows = await db
    .select({
      id: outboxEvents.id,
      type: outboxEvents.type,
      aggregateType: outboxEvents.aggregateType,
      aggregateId: outboxEvents.aggregateId,
      channel: outboxEvents.channel,
      correlationId: outboxEvents.correlationId,
      attempts: outboxEvents.attempts,
      maxAttempts: outboxEvents.maxAttempts,
      lastError: outboxEvents.lastError,
      lastDurationMs: outboxEvents.lastDurationMs,
      deadLetteredAt: outboxEvents.deadLetteredAt,
      requeuedAt: outboxEvents.requeuedAt,
      createdAt: outboxEvents.createdAt,
    })
    .from(outboxEvents)
    .where(eq(outboxEvents.status, "FAILED"))
    .orderBy(desc(outboxEvents.deadLetteredAt), desc(outboxEvents.createdAt))
    .limit(safeLimit);

  return rows.map((row) => ({
    ...row,
    lastError: row.lastError ? sanitizeOperationalError(row.lastError) : null,
  }));
}

export async function requeueDeadLetterJob(
  db: Pick<Database, "transaction">,
  id: string,
  options: {
    actorUserId?: string | null;
    organizationId?: string | null;
    correlationId?: string;
    ip?: string | null;
    now?: Date;
    logger?: StructuredLogger;
  } = {},
) {
  const now = options.now ?? new Date();
  const logger =
    options.logger ??
    createStructuredLogger({ component: "outbox-dead-letter" });

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({
        id: outboxEvents.id,
        status: outboxEvents.status,
        type: outboxEvents.type,
        aggregateType: outboxEvents.aggregateType,
        aggregateId: outboxEvents.aggregateId,
        correlationId: outboxEvents.correlationId,
        attempts: outboxEvents.attempts,
      })
      .from(outboxEvents)
      .where(eq(outboxEvents.id, id))
      .limit(1);

    if (!existing) {
      throw new AuthError(404, "Job não encontrado na fila de falhas.");
    }
    if (existing.status !== "FAILED") {
      throw new AuthError(
        409,
        "Somente jobs com falha terminal podem ser reprocessados.",
      );
    }

    if (
      existing.type === "RFQ_INVITE_SENT" &&
      existing.aggregateType === "rfq_invite"
    ) {
      const [invite] = await tx
        .select({
          id: rfqInvites.id,
          status: rfqInvites.status,
          revokedAt: rfqInvites.revokedAt,
          magicTokenHash: rfqInvites.magicTokenHash,
          tokenExpiresAt: rfqInvites.tokenExpiresAt,
          rfqStatus: rfqs.status,
          deadlineAt: rfqs.deadlineAt,
        })
        .from(rfqInvites)
        .innerJoin(rfqs, eq(rfqs.id, rfqInvites.rfqId))
        .where(eq(rfqInvites.id, existing.aggregateId))
        .for("update", { of: rfqInvites });

      const inviteInactive =
        !invite ||
        !!invite.revokedAt ||
        (invite.status !== "PENDING" && invite.status !== "VIEWED") ||
        invite.rfqStatus !== "OPEN" ||
        (!!invite.deadlineAt && invite.deadlineAt <= now);

      if (inviteInactive) {
        throw new AuthError(
          409,
          "O convite ou a cotação não está mais ativo para reprocessamento.",
        );
      }

      if (
        invite.magicTokenHash &&
        (!invite.tokenExpiresAt || invite.tokenExpiresAt <= now)
      ) {
        await tx
          .update(rfqInvites)
          .set({
            magicTokenHash: null,
            tokenExpiresAt: null,
            updatedAt: now,
          })
          .where(eq(rfqInvites.id, invite.id));
      }
    }

    const [updated] = await tx
      .update(outboxEvents)
      .set({
        status: "PENDING",
        attempts: 0,
        availableAt: now,
        processedAt: null,
        deadLetteredAt: null,
        requeuedAt: now,
        lockedAt: null,
        lockedBy: null,
        lastError: null,
      })
      .where(and(eq(outboxEvents.id, id), eq(outboxEvents.status, "FAILED")))
      .returning({
        id: outboxEvents.id,
        type: outboxEvents.type,
        status: outboxEvents.status,
        attempts: outboxEvents.attempts,
        availableAt: outboxEvents.availableAt,
        requeuedAt: outboxEvents.requeuedAt,
        correlationId: outboxEvents.correlationId,
      });

    if (!updated) {
      throw new AuthError(
        409,
        "O job já foi alterado por outra operação de reprocessamento.",
      );
    }

    await recordAuditEvent(tx, {
      organizationId: options.organizationId ?? null,
      actorUserId: options.actorUserId ?? null,
      action: "outbox.requeued",
      entityType: "outbox_event",
      entityId: updated.id,
      outcome: "SUCCESS",
      source: options.actorUserId ? "ADMIN" : "SYSTEM",
      correlationId: options.correlationId ?? existing.correlationId,
      ip: options.ip ?? null,
      metadata: {
        jobType: existing.type,
        aggregateType: existing.aggregateType,
        aggregateId: existing.aggregateId,
        previousAttempts: existing.attempts,
      },
    });

    logger.info(
      "worker.job.requeued",
      {
        jobId: updated.id,
        type: existing.type,
        aggregateType: existing.aggregateType,
        aggregateId: existing.aggregateId,
        previousAttempts: existing.attempts,
      },
      options.correlationId ?? existing.correlationId,
    );

    return updated;
  });
}
