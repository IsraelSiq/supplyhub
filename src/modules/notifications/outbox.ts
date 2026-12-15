import { and, asc, eq, inArray, lte, or, sql } from "drizzle-orm";
import type { Database } from "@/db";
import { outboxEvents } from "@/db/schema";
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
type Settlement =
  | { status: "SENT"; processedAt: Date; lastError: null }
  | { status: "PENDING"; availableAt: Date; lastError: string }
  | { status: "FAILED"; processedAt: Date; lastError: string };

export interface OutboxStore {
  enqueue(event: OutboxInsert, idempotencyKey?: string): Promise<OutboxRow>;
  claimDue(now: Date, leaseUntil: Date, limit: number): Promise<OutboxRow[]>;
  settle(id: string, attempt: number, result: Settlement): Promise<boolean>;
}

const supportedTypes = [
  "RFQ_INVITE_SENT",
  "QUOTE_SUBMITTED",
  "ORDER_CONFIRMED",
];

export function createDrizzleOutboxStore(
  db: Pick<Database, "transaction" | "update">,
): OutboxStore {
  return {
    enqueue(event, idempotencyKey) {
      return db.transaction(async (tx) => {
        if (idempotencyKey && event.channel) {
          const key = JSON.stringify([
            event.type,
            event.aggregateId.toLowerCase(),
            event.channel,
            idempotencyKey,
          ]);
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${`supplyhub:outbox:${key}`}, 0))`,
          );
          const [existing] = await tx
            .select()
            .from(outboxEvents)
            .where(
              and(
                eq(outboxEvents.type, event.type),
                eq(outboxEvents.aggregateId, event.aggregateId),
                eq(outboxEvents.channel, event.channel),
                sql`${outboxEvents.payload}->>'idempotencyKey' = ${idempotencyKey}`,
              ),
            )
            .limit(1);
          if (existing) return existing;
        }
        const [created] = await tx
          .insert(outboxEvents)
          .values(event)
          .returning();
        return created;
      });
    },
    claimDue(now, leaseUntil, limit) {
      return db.transaction(async (tx) => {
        const rows = await tx
          .select({ id: outboxEvents.id })
          .from(outboxEvents)
          .where(
            and(
              inArray(outboxEvents.type, supportedTypes),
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
        return tx
          .update(outboxEvents)
          .set({
            status: "PROCESSING",
            attempts: sql`${outboxEvents.attempts} + 1`,
            availableAt: leaseUntil,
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
    async settle(id, attempt, result) {
      const [updated] = await db
        .update(outboxEvents)
        .set(result)
        .where(
          and(
            eq(outboxEvents.id, id),
            eq(outboxEvents.status, "PROCESSING"),
            eq(outboxEvents.attempts, attempt),
          ),
        )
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
        payload: { event: payload, phone, idempotencyKey, recipientEmail },
      },
      idempotencyKey,
    );
  }
}

type DispatchResult = {
  id: string;
  status: Settlement["status"] | "LEASE_LOST";
  whatsAppUrl?: string;
};

type DispatcherOptions = {
  email: EmailAdapter;
  makeInviteLink: (inviteId: string) => Promise<string>;
  maxAttempts?: number;
  baseDelayMs?: number;
  clock?: () => Date;
};

export class OutboxDispatcher {
  private readonly maxAttempts: number;
  private readonly baseDelayMs: number;
  private readonly clock: () => Date;

  constructor(
    private readonly store: OutboxStore,
    private readonly options: DispatcherOptions,
  ) {
    this.maxAttempts = options.maxAttempts ?? 5;
    this.baseDelayMs = options.baseDelayMs ?? 30_000;
    this.clock = options.clock ?? (() => new Date());
    if (
      !Number.isSafeInteger(this.maxAttempts) ||
      this.maxAttempts < 1 ||
      !Number.isSafeInteger(this.baseDelayMs) ||
      this.baseDelayMs < 1
    ) {
      throw new Error("Configuração de retentativas inválida.");
    }
  }

  async processPending(limit = 10): Promise<DispatchResult[]> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 20)
      throw new Error("Tamanho do lote inválido.");
    const now = this.clock();
    const rows = await this.store.claimDue(
      now,
      new Date(now.getTime() + 5 * 60_000),
      limit,
    );
    return Promise.all(rows.map((row) => this.process(row)));
  }

  private async process(row: OutboxRow): Promise<DispatchResult> {
    let settlement: Settlement;
    let whatsAppUrl: string | undefined;
    try {
      if (row.attempts > this.maxAttempts)
        throw new Error("Limite de tentativas excedido.");
      whatsAppUrl = await this.dispatch(row);
      settlement = {
        status: "SENT",
        processedAt: this.clock(),
        lastError: null,
      };
    } catch (error) {
      const lastError =
        error instanceof ResendDeliveryError
          ? error.message
          : "Não foi possível processar a notificação.";
      const now = this.clock();
      const delay = Math.min(
        this.baseDelayMs * 2 ** (row.attempts - 1),
        60 * 60_000,
      );
      settlement =
        row.attempts >= this.maxAttempts
          ? { status: "FAILED", lastError, processedAt: now }
          : {
              status: "PENDING",
              lastError,
              availableAt: new Date(now.getTime() + delay),
            };
    }
    if (!(await this.store.settle(row.id, row.attempts, settlement))) {
      return { id: row.id, status: "LEASE_LOST" };
    }
    return { id: row.id, status: settlement.status, whatsAppUrl };
  }

  private async dispatch(row: OutboxRow): Promise<string | undefined> {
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

    let event: NotificationEvent;
    if (input.type === "RFQ_INVITE_SENT") {
      const { inviteId, ...payload } = input.payload;
      const link = await this.options.makeInviteLink(inviteId);
      event = notificationEventSchema.parse({
        type: input.type,
        payload: { ...payload, link },
      });
    } else {
      event = input;
    }
    if (input.channel === "WHATSAPP_LINK")
      return buildEventWhatsAppLink(event, input.phone);
    if (!input.recipientEmail) throw new Error("Destinatário não informado.");
    await this.options.email.send({
      ...renderNotificationEmail(event),
      to: input.recipientEmail,
      idempotencyKey: `supplyhub-outbox/${row.id}`,
    });
  }
}
