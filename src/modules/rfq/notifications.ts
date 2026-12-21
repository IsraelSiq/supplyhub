import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { organizations, outboxEvents, rfqInvites } from "@/db/schema";
import { AuthError } from "@/modules/auth-orgs/errors";
import type { Transaction } from "@/modules/auth-orgs/session";
import {
  createDrizzleOutboxStore,
  notificationLinkSchema,
  OutboxService,
  type OutboxEventInput,
} from "@/modules/notifications";
import { sanitizeOperationalError } from "@/modules/observability";
import { companyName } from "./access";

export type RfqInviteEmailStatus =
  "PENDING" | "PROCESSING" | "SENT" | "FAILED" | "NOT_CONFIGURED";

export type RfqInviteDelivery = {
  inviteId: string;
  supplierName: string;
  inviteStatus: (typeof rfqInvites.$inferSelect)["status"];
  emailStatus: RfqInviteEmailStatus;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  sentAt: Date | null;
  failedAt: Date | null;
};

export function appLink(path: string) {
  const origin = notificationLinkSchema.safeParse(
    process.env.NEXT_PUBLIC_APP_URL ??
      (process.env.NODE_ENV === "production"
        ? undefined
        : "http://localhost:3000"),
  );
  if (
    !origin.success ||
    (process.env.NODE_ENV === "production" &&
      !origin.data.startsWith("https://"))
  )
    throw new AuthError(503, "URL pública de notificações não configurada.");
  return new URL(path, origin.data).href;
}

export function enqueueEmail(
  tx: Transaction,
  email: string | null,
  input: OutboxEventInput,
) {
  const recipient = z.email().safeParse(email);
  if (!recipient.success) return;
  return new OutboxService(createDrizzleOutboxStore(tx)).enqueue({
    ...input,
    channel: "EMAIL",
    recipientEmail: recipient.data,
  });
}

export async function listRfqInviteDeliveries(
  tx: Transaction,
  rfqId: string,
): Promise<RfqInviteDelivery[]> {
  const invites = await tx
    .select({
      inviteId: rfqInvites.id,
      inviteStatus: rfqInvites.status,
      legalName: organizations.legalName,
      tradeName: organizations.tradeName,
    })
    .from(rfqInvites)
    .innerJoin(
      organizations,
      eq(organizations.id, rfqInvites.supplierOrganizationId),
    )
    .where(eq(rfqInvites.rfqId, rfqId))
    .orderBy(asc(rfqInvites.createdAt), asc(rfqInvites.id));

  if (!invites.length) return [];

  const events = await tx
    .select({
      aggregateId: outboxEvents.aggregateId,
      status: outboxEvents.status,
      attempts: outboxEvents.attempts,
      maxAttempts: outboxEvents.maxAttempts,
      lastError: outboxEvents.lastError,
      processedAt: outboxEvents.processedAt,
      deadLetteredAt: outboxEvents.deadLetteredAt,
      createdAt: outboxEvents.createdAt,
    })
    .from(outboxEvents)
    .where(
      and(
        eq(outboxEvents.aggregateType, "rfq_invite"),
        eq(outboxEvents.channel, "EMAIL"),
        inArray(
          outboxEvents.aggregateId,
          invites.map((invite) => invite.inviteId),
        ),
      ),
    )
    .orderBy(desc(outboxEvents.createdAt));

  const latestByInvite = new Map<string, (typeof events)[number]>();
  for (const event of events) {
    if (!latestByInvite.has(event.aggregateId)) {
      latestByInvite.set(event.aggregateId, event);
    }
  }

  return invites.map((invite) => {
    const event = latestByInvite.get(invite.inviteId);
    const supplierName = companyName({
      legalName: invite.legalName,
      tradeName: invite.tradeName,
    });
    if (!event) {
      return {
        inviteId: invite.inviteId,
        supplierName,
        inviteStatus: invite.inviteStatus,
        emailStatus: "NOT_CONFIGURED",
        attempts: 0,
        maxAttempts: 0,
        lastError: "Fornecedor sem e-mail válido cadastrado.",
        sentAt: null,
        failedAt: null,
      };
    }
    return {
      inviteId: invite.inviteId,
      supplierName,
      inviteStatus: invite.inviteStatus,
      emailStatus: event.status,
      attempts: event.attempts,
      maxAttempts: event.maxAttempts,
      lastError: event.lastError
        ? sanitizeOperationalError(event.lastError)
        : null,
      sentAt: event.status === "SENT" ? event.processedAt : null,
      failedAt:
        event.status === "FAILED"
          ? (event.deadLetteredAt ?? event.processedAt)
          : null,
    };
  });
}

export async function listRfqFailedDeliveryCounts(
  tx: Transaction,
  rfqIds: string[],
): Promise<Record<string, number>> {
  if (!rfqIds.length) return {};
  const invites = await tx
    .select({
      inviteId: rfqInvites.id,
      rfqId: rfqInvites.rfqId,
    })
    .from(rfqInvites)
    .where(inArray(rfqInvites.rfqId, rfqIds));

  if (!invites.length) return {};

  const rfqByInvite = new Map(
    invites.map((invite) => [invite.inviteId, invite.rfqId]),
  );
  const events = await tx
    .select({
      aggregateId: outboxEvents.aggregateId,
      status: outboxEvents.status,
      createdAt: outboxEvents.createdAt,
    })
    .from(outboxEvents)
    .where(
      and(
        eq(outboxEvents.aggregateType, "rfq_invite"),
        eq(outboxEvents.channel, "EMAIL"),
        inArray(
          outboxEvents.aggregateId,
          invites.map((invite) => invite.inviteId),
        ),
      ),
    )
    .orderBy(desc(outboxEvents.createdAt));

  const seenInvites = new Set<string>();
  const counts: Record<string, number> = {};
  for (const event of events) {
    if (seenInvites.has(event.aggregateId)) continue;
    seenInvites.add(event.aggregateId);
    if (event.status === "FAILED") {
      const rfqId = rfqByInvite.get(event.aggregateId);
      if (rfqId) {
        counts[rfqId] = (counts[rfqId] ?? 0) + 1;
      }
    }
  }
  return counts;
}
