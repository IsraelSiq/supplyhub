import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import {
  recordAuditEvent,
  resolveCorrelationId,
  runWithCorrelationId,
  withCorrelationHeader,
} from "@/modules/audit";
import {
  enqueueSupplierDocumentReminders,
  purgeSupplierDocumentFiles,
  resolveSupplierDocumentReminderRecipient,
} from "@/modules/compliance/supplier-document-reminders";
import {
  createDrizzleMagicTokenStore,
  createDrizzleOutboxStore,
  createEmailAdapter,
  MagicTokenService,
  notificationLinkSchema,
  OutboxDispatcher,
  type EmailAdapter,
} from "@/modules/notifications";
import {
  createStructuredLogger,
  sanitizeOperationalError,
} from "@/modules/observability";
import { rateLimit } from "@/modules/platform/rate-limit";
import { purgeExpiredPriceSnapshots } from "@/modules/price-history/service";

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

    return rateLimit("POST /api/notifications/process", request, async () => {
      try {
        const db = getDb();
        await enqueueSupplierDocumentReminders(db);
        const logger = createStructuredLogger({
          component: "notifications-worker",
        });
        const tokens = new MagicTokenService(
          createDrizzleMagicTokenStore(db, correlationId),
        );
        let email: EmailAdapter | undefined;
        const dispatcher = new OutboxDispatcher(createDrizzleOutboxStore(db), {
          logger,
          resolveSupplierDocumentReminderRecipient: (id) =>
            resolveSupplierDocumentReminderRecipient(db, id),
          email: {
            send(message) {
              email ??= createEmailAdapter();
              return email.send(message);
            },
          },
          async makeInviteLink(inviteId) {
            const secret = env.NOTIFICATIONS_MAGIC_SECRET;
            const origin = notificationLinkSchema.parse(
              env.NEXT_PUBLIC_APP_URL,
            );
            if (
              !secret ||
              (env.NODE_ENV === "production" && !origin.startsWith("https://"))
            ) {
              throw new Error("Entrega de links mágicos não configurada.");
            }
            const { token } = await tokens.issueDeliveryToken(inviteId, secret);
            return new URL(`/r/${token}`, origin).href;
          },
          async onDeadLetter({ row, reason, correlationId: jobCorrelationId }) {
            await recordAuditEvent(db, {
              action: "outbox.dead_lettered",
              entityType: "outbox_event",
              entityId: row.id,
              outcome: "FAILURE",
              source: "WORKER",
              correlationId: jobCorrelationId,
              metadata: {
                jobType: row.type,
                aggregateType: row.aggregateType,
                aggregateId: row.aggregateId,
                channel: row.channel,
                attempts: row.attempts,
                reason,
              },
            });
          },
        });
        const results = await dispatcher.processPending();
        await purgeSupplierDocumentFiles(db);
        await purgeExpiredPriceSnapshots(db);
        return withCorrelationHeader(
          NextResponse.json({ results }, { headers }),
          correlationId,
        );
      } catch (error) {
        createStructuredLogger({ component: "notifications-worker" }).error(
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
