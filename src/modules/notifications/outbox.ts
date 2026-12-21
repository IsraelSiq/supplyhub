import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, lte, or, sql } from "drizzle-orm";
import type { Database } from "@/db";
import { outboxEvents } from "@/db/schema";
import {
  getCurrentCorrelationId,
  normalizeCorrelationId,
  resolveCorrelationId,
} from "@/modules/audit";
import type {
  StructuredLogger,
  WorkerRunMetrics,
} from "@/modules/observability";
import { OutboxJobTimeoutError, OutboxWorker } from "@/modules/worker";
import { renderNotificationEmail } from "./email-templates";
import {
  notificationEventSchema,
  outboxEventInputSchema,
  type NotificationEvent,
  type OutboxEventInput,
} from "./events";
import { ResendDeliveryError, type EmailAdapter } from "./resend-adapter";
import { buildEventWhatsAppLink, normalizeBrazilianPhone } from "./whatsapp";

export type OutboxRow = typeof outboxEvents.$inferSelect;
type OutboxInsert = typeof outboxEvents.$inferInsert;

export type OutboxSettlement =
  | {
      status: "SENT";
      processedAt: Date;
      deadLetteredAt?: null;
      lockedAt?: null;
      lockedBy?: null;
      lastDurationMs?: number;
      lastError: null;
    }
  | {
      status: "PENDING";
      availableAt: Date;
      lockedAt?: null;
      lockedBy?: null;
      lastDurationMs?: number;
      lastError: string;
    }
  | {
      status: "FAILED";
      processedAt: Date;
      deadLetteredAt?: Date;
      lockedAt?: null;
      lockedBy?: null;
      lastDurationMs?: number;
      lastError: string;
    };

export type ClaimDueOptions = {
  supportedTypes?: string[];
  workerId?: string;
};

export interface OutboxStore {
  enqueue(event: OutboxInsert, idempotencyKey?: string): Promise<OutboxRow>;
  claimDue(
    now: Date,
    leaseUntil: Date,
    limit: number,
    options?: ClaimDueOptions,
  ): Promise<OutboxRow[]>;
  settle(
    id: string,
    attempt: number,
    result: OutboxSettlement,
    options?: { lockedBy?: string | null },
  ): Promise<boolean>;
}

const defaultNotificationTypes = [
  "RFQ_INVITE_SENT",
  "QUOTE_SUBMITTED",
  "RFQ_NEGOTIATION_UPDATED",
  "ORDER_CONFIRMED",
  "REQUISITION_APPROVED",
  "REQUISITION_REJECTED",
  "SUPPLIER_DOCUMENT_EXPIRING",
];

export function createDrizzleOutboxStore(
  db: Pick<Database, "transaction" | "update">,
): OutboxStore {
  return {
    enqueue(event, idempotencyKey) {
      const resolvedIdempotencyKey =
        idempotencyKey ?? event.idempotencyKey ?? undefined;
      const resolvedCorrelationId =
        normalizeCorrelationId(event.correlationId) ??
        getCurrentCorrelationId() ??
        resolveCorrelationId();
      const toInsert: OutboxInsert = {
        ...event,
        idempotencyKey: resolvedIdempotencyKey ?? null,
        correlationId: resolvedCorrelationId,
      };

      return db.transaction(async (tx) => {
        if (resolvedIdempotencyKey && toInsert.channel) {
          const key = JSON.stringify([
            toInsert.type,
            toInsert.aggregateId.toLowerCase(),
            toInsert.channel,
            resolvedIdempotencyKey,
          ]);
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${`supplyhub:outbox:${key}`}, 0))`,
          );
          const [existing] = await tx
            .select()
            .from(outboxEvents)
            .where(
              and(
                eq(outboxEvents.type, toInsert.type),
                eq(outboxEvents.aggregateId, toInsert.aggregateId),
                eq(outboxEvents.channel, toInsert.channel),
                or(
                  eq(outboxEvents.idempotencyKey, resolvedIdempotencyKey),
                  sql`${outboxEvents.payload}->>'idempotencyKey' = ${resolvedIdempotencyKey}`,
                ),
              ),
            )
            .limit(1);
          if (existing) return existing;
        }
        const [created] = await tx
          .insert(outboxEvents)
          .values(toInsert)
          .returning();
        return created;
      });
    },
    claimDue(now, leaseUntil, limit, options) {
      const types = options?.supportedTypes?.length
        ? options.supportedTypes
        : defaultNotificationTypes;
      return db.transaction(async (tx) => {
        const rows = await tx
          .select({ id: outboxEvents.id })
          .from(outboxEvents)
          .where(
            and(
              inArray(outboxEvents.type, types),
              or(
                eq(outboxEvents.status, "PENDING"),
                eq(outboxEvents.status, "PROCESSING"),
              ),
              lte(outboxEvents.availableAt, now),
            ),
          )
          .orderBy(
            asc(outboxEvents.availableAt),
            asc(outboxEvents.createdAt),
            asc(outboxEvents.id),
          )
          .limit(limit)
          .for("update", { skipLocked: true });
        if (!rows.length) return [];
        const leaseOwner =
          `${options?.workerId ?? "outbox-worker"}:${randomUUID().slice(0, 8)}`.slice(
            0,
            120,
          );
        return tx
          .update(outboxEvents)
          .set({
            status: "PROCESSING",
            attempts: sql`${outboxEvents.attempts} + 1`,
            availableAt: leaseUntil,
            lockedAt: now,
            lockedBy: leaseOwner,
            lastAttemptAt: now,
          })
          .where(
            inArray(
              outboxEvents.id,
              rows.map(({ id }) => id),
            ),
          )
          .returning();
      });
    },
    async settle(id, attempt, result, options) {
      const conditions = [
        eq(outboxEvents.id, id),
        eq(outboxEvents.status, "PROCESSING"),
        eq(outboxEvents.attempts, attempt),
      ];
      if (options?.lockedBy) {
        conditions.push(eq(outboxEvents.lockedBy, options.lockedBy));
      }
      const [updated] = await db
        .update(outboxEvents)
        .set({
          ...result,
          lockedAt: null,
          lockedBy: null,
        })
        .where(and(...conditions))
        .returning({ id: outboxEvents.id });
      return !!updated;
    },
  };
}

export class OutboxService {
  constructor(private readonly store: OutboxStore) {}

  enqueue(input: OutboxEventInput) {
    const {
      payload,
      type,
      channel,
      aggregateId,
      aggregateType,
      availableAt,
      phone,
      idempotencyKey,
      correlationId,
      maxAttempts,
      recipientEmail,
    } = outboxEventInputSchema.parse(input);
    if (channel === "WHATSAPP_LINK" && phone) normalizeBrazilianPhone(phone);
    return this.store.enqueue(
      {
        type,
        channel,
        aggregateId,
        aggregateType,
        availableAt,
        idempotencyKey: idempotencyKey ?? null,
        correlationId:
          normalizeCorrelationId(correlationId) ??
          getCurrentCorrelationId() ??
          resolveCorrelationId(),
        maxAttempts,
        payload: { event: payload, phone, idempotencyKey, recipientEmail },
      },
      idempotencyKey,
    );
  }
}

export type DispatchResult = {
  id: string;
  status: OutboxSettlement["status"] | "LEASE_LOST";
  whatsAppUrl?: string;
};

type DispatcherOptions = {
  email: EmailAdapter;
  makeInviteLink: (inviteId: string) => Promise<string>;
  resolveSupplierDocumentReminderRecipient?: (
    id: string,
  ) => Promise<string | undefined>;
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
};

export class OutboxDispatcher {
  private readonly worker: OutboxWorker<string | undefined>;

  constructor(
    store: OutboxStore,
    private readonly options: DispatcherOptions,
  ) {
    const handler = (row: OutboxRow, context: { signal: AbortSignal }) =>
      this.dispatch(row, context.signal);
    this.worker = new OutboxWorker<string | undefined>(
      store,
      {
        RFQ_INVITE_SENT: handler,
        QUOTE_SUBMITTED: handler,
        RFQ_NEGOTIATION_UPDATED: handler,
        ORDER_CONFIRMED: handler,
        ORDER_STATUS_UPDATED: handler,
        ORDER_RECEIPT_RECORDED: handler,
        REQUISITION_APPROVED: handler,
        REQUISITION_REJECTED: handler,
        SUPPLIER_DOCUMENT_EXPIRING: handler,
      },
      {
        workerId: options.workerId,
        maxAttempts: options.maxAttempts,
        baseDelayMs: options.baseDelayMs,
        maxDelayMs: options.maxDelayMs,
        leaseMs: options.leaseMs,
        jobTimeoutMs: options.jobTimeoutMs,
        clock: options.clock,
        logger: options.logger,
        onDeadLetter: options.onDeadLetter,
        formatError: (error) => {
          if (error instanceof ResendDeliveryError) return error.message;
          if (error instanceof OutboxJobTimeoutError) return error.message;
          return "Não foi possível processar a notificação.";
        },
      },
    );
  }

  async processPendingWithMetrics(limit = 10): Promise<{
    results: DispatchResult[];
    metrics: WorkerRunMetrics;
  }> {
    const { results, metrics } = await this.worker.processBatch(limit);
    return {
      metrics,
      results: results.map((item) => ({
        id: item.id,
        status: item.status,
        whatsAppUrl: item.output,
      })),
    };
  }

  async processPending(limit = 10): Promise<DispatchResult[]> {
    const { results } = await this.processPendingWithMetrics(limit);
    return results;
  }

  private async dispatch(
    row: OutboxRow,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    const assertNotAborted = () => {
      if (signal.aborted) {
        throw new OutboxJobTimeoutError(this.options.jobTimeoutMs ?? 30_000);
      }
    };
    assertNotAborted();
    const input = outboxEventInputSchema.parse({
      type: row.type,
      payload: row.payload.event,
      aggregateId: row.aggregateId,
      aggregateType: row.aggregateType,
      channel: row.channel,
      phone: row.payload.phone,
      recipientEmail: row.payload.recipientEmail,
    });
    if (input.channel === "IN_APP") return;
    let recipientEmail = input.recipientEmail;
    if (input.type === "SUPPLIER_DOCUMENT_EXPIRING") {
      if (input.channel !== "EMAIL") return;
      const resolveRecipient =
        this.options.resolveSupplierDocumentReminderRecipient;
      if (!resolveRecipient)
        throw new Error("Verificação do documento não configurada.");
      recipientEmail = await resolveRecipient(input.aggregateId);
      if (!recipientEmail) return;
    }

    let event: NotificationEvent;
    if (input.type === "RFQ_INVITE_SENT") {
      const { inviteId, ...payload } = input.payload;
      const link = await this.options.makeInviteLink(inviteId);
      assertNotAborted();
      event = notificationEventSchema.parse({
        type: input.type,
        payload: { ...payload, link },
      });
    } else {
      event = input;
    }
    if (input.channel === "WHATSAPP_LINK")
      return buildEventWhatsAppLink(event, input.phone);
    if (!recipientEmail) throw new Error("Destinatário não informado.");
    assertNotAborted();
    await this.options.email.send({
      ...renderNotificationEmail(event),
      to: recipientEmail,
      idempotencyKey: `supplyhub-outbox/${row.id}`,
    });
  }
}
