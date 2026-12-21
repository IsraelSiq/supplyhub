import { alias } from "drizzle-orm/pg-core";
import { and, asc, eq, inArray, max } from "drizzle-orm";
import { getDb } from "@/db";
import {
  organizations,
  privateStorageObjects,
  rfqInvites,
  rfqNegotiationAttachments,
  rfqNegotiationEvents,
  rfqs,
  users,
} from "@/db/schema";
import { recordAuditEvent } from "@/modules/audit";
import { AuthError } from "@/modules/auth-orgs/errors";
import type { TenantIdentity, Transaction } from "@/modules/auth-orgs/session";
import { companyName, notFound, workflowActor } from "./access";
import type { NegotiationInput } from "./negotiation-input";
import { appLink, enqueueEmail } from "./notifications";

export type NegotiationAccess = {
  identity: TenantIdentity;
  rfqId: string;
  inviteId: string;
};

const activeInviteStatuses = ["PENDING", "VIEWED", "RESPONDED"] as const;
const supplier = alias(organizations, "negotiation_supplier");
const buyer = alias(organizations, "negotiation_buyer");

export function negotiationPath({
  rfqId,
  inviteId,
}: Omit<NegotiationAccess, "identity">) {
  return `/api/rfqs/${rfqId}/negotiation/${inviteId}`;
}

export function buyerNegotiationPage(rfqId: string, inviteId?: string) {
  const path = `/cotacoes/${rfqId}`;
  if (!inviteId) return path;
  return `${path}?${new URLSearchParams({ negociacao: inviteId })}#negociacao`;
}

export function supplierNegotiationPage(inviteId: string) {
  return `/fornecedores/cotacoes/${inviteId}#negociacao`;
}

export async function negotiationScope(
  tx: Transaction,
  { identity, rfqId, inviteId }: NegotiationAccess,
  lock = false,
) {
  const query = tx
    .select({ rfq: rfqs, invite: rfqInvites, supplier, buyer })
    .from(rfqs)
    .innerJoin(rfqInvites, eq(rfqInvites.rfqId, rfqs.id))
    .innerJoin(supplier, eq(supplier.id, rfqInvites.supplierOrganizationId))
    .innerJoin(buyer, eq(buyer.id, rfqs.buyerOrganizationId))
    .where(and(eq(rfqs.id, rfqId), eq(rfqInvites.id, inviteId)));
  const [scope] = lock
    ? await query.for("update", { of: [rfqs, rfqInvites] })
    : await query;
  if (
    !scope ||
    !activeInviteStatuses.some((status) => status === scope.invite.status)
  )
    notFound();
  const side =
    scope.buyer.id === identity.organizationId
      ? "buyer"
      : scope.supplier.id === identity.organizationId
        ? "supplier"
        : notFound();
  const actor = await workflowActor(tx, identity, side, true);
  const recipient = side === "buyer" ? scope.supplier : scope.buyer;
  const canWrite =
    scope.rfq.status === "OPEN" &&
    (!scope.rfq.deadlineAt || scope.rfq.deadlineAt > new Date()) &&
    recipient.status !== "SUSPENDED";
  if (lock && !canWrite)
    throw new AuthError(
      409,
      "Esta negociação não está aberta para alterações.",
    );
  return { ...scope, side, actor, recipient, canWrite };
}

export async function listNegotiationSuppliers(
  identity: TenantIdentity,
  rfqId: string,
) {
  return getDb().transaction(async (tx) => {
    try {
      await workflowActor(tx, identity, "buyer", true);
    } catch (error) {
      if (error instanceof AuthError && error.status === 403) return [];
      throw error;
    }
    return tx
      .select({
        id: rfqInvites.id,
        name: supplier.legalName,
        tradeName: supplier.tradeName,
      })
      .from(rfqInvites)
      .innerJoin(rfqs, eq(rfqs.id, rfqInvites.rfqId))
      .innerJoin(supplier, eq(supplier.id, rfqInvites.supplierOrganizationId))
      .where(
        and(
          eq(rfqs.id, rfqId),
          eq(rfqs.buyerOrganizationId, identity.organizationId),
          inArray(rfqInvites.status, activeInviteStatuses),
        ),
      )
      .orderBy(asc(supplier.legalName), asc(rfqInvites.id));
  });
}

export async function readNegotiation(access: NegotiationAccess) {
  return getDb().transaction(async (tx) => {
    const { canWrite, recipient } = await negotiationScope(tx, access);
    const events = await tx
      .select({ event: rfqNegotiationEvents, actorName: users.name })
      .from(rfqNegotiationEvents)
      .innerJoin(users, eq(users.id, rfqNegotiationEvents.actorUserId))
      .where(eq(rfqNegotiationEvents.inviteId, access.inviteId))
      .orderBy(
        asc(rfqNegotiationEvents.createdAt),
        asc(rfqNegotiationEvents.id),
      );
    const attachments = await tx
      .select({
        id: rfqNegotiationAttachments.objectId,
        eventId: rfqNegotiationAttachments.eventId,
        mime: privateStorageObjects.mime,
        scanStatus: privateStorageObjects.scanStatus,
        retainUntil: privateStorageObjects.retainUntil,
        createdAt: privateStorageObjects.createdAt,
      })
      .from(rfqNegotiationAttachments)
      .innerJoin(
        privateStorageObjects,
        eq(privateStorageObjects.id, rfqNegotiationAttachments.objectId),
      )
      .where(eq(rfqNegotiationAttachments.inviteId, access.inviteId))
      .orderBy(
        asc(privateStorageObjects.createdAt),
        asc(rfqNegotiationAttachments.objectId),
      );
    const decisions = new Map(
      events.flatMap(({ event }) =>
        event.proposalId &&
        (event.kind === "ACCEPTED" || event.kind === "REJECTED")
          ? [[event.proposalId, event.kind] as const]
          : [],
      ),
    );
    const now = new Date();
    return {
      canWrite,
      counterpart: companyName(recipient),
      events: events.map(({ event, actorName }) => ({
        id: event.id,
        kind: event.kind,
        actorName,
        own: event.actorOrganizationId === access.identity.organizationId,
        message: event.message,
        terms: event.terms,
        version: event.version,
        validUntil: event.validUntil,
        proposalId: event.proposalId,
        createdAt: event.createdAt,
        status: event.validUntil
          ? (decisions.get(event.id) ??
            (now >= event.validUntil
              ? ("EXPIRED" as const)
              : ("PENDING" as const)))
          : null,
      })),
      attachments: attachments.map(({ retainUntil, ...attachment }) => ({
        ...attachment,
        available: attachment.scanStatus === "CLEAN" && retainUntil > now,
      })),
    };
  });
}

export async function notifyNegotiation(
  tx: Transaction,
  access: NegotiationAccess,
  scope: Awaited<ReturnType<typeof negotiationScope>>,
  id: string,
  correlationId?: string,
) {
  const path =
    scope.side === "buyer"
      ? supplierNegotiationPage(access.inviteId)
      : buyerNegotiationPage(access.rfqId, access.inviteId);
  await enqueueEmail(tx, scope.recipient.email, {
    type: "RFQ_NEGOTIATION_UPDATED",
    channel: "EMAIL",
    aggregateType: "rfq_negotiation",
    aggregateId: id,
    idempotencyKey: `rfq-negotiation:${id}`,
    correlationId,
    payload: { senderName: companyName(scope.actor), link: appLink(path) },
  });
}

export async function writeNegotiation(
  access: NegotiationAccess,
  input: NegotiationInput,
  correlationId?: string,
) {
  return getDb().transaction(async (tx) => {
    const scope = await negotiationScope(tx, access, true);
    const createdAt = new Date();
    const values: typeof rfqNegotiationEvents.$inferInsert = {
      inviteId: access.inviteId,
      actorOrganizationId: access.identity.organizationId,
      actorUserId: access.identity.userId,
      kind: input.kind,
      createdAt,
    };
    if (input.kind === "MESSAGE") {
      values.message = input.message;
    } else if (input.kind === "PROPOSAL") {
      const [{ latest }] = await tx
        .select({ latest: max(rfqNegotiationEvents.version) })
        .from(rfqNegotiationEvents)
        .where(eq(rfqNegotiationEvents.inviteId, access.inviteId));
      values.version = (latest ?? 0) + 1;
      values.terms = input.terms;
      values.validUntil = new Date(
        createdAt.getTime() + input.validityHours * 3_600_000,
      );
    } else {
      const [proposal] = await tx
        .select({
          actor: rfqNegotiationEvents.actorOrganizationId,
          validUntil: rfqNegotiationEvents.validUntil,
        })
        .from(rfqNegotiationEvents)
        .where(
          and(
            eq(rfqNegotiationEvents.inviteId, access.inviteId),
            eq(rfqNegotiationEvents.id, input.proposalId),
            eq(rfqNegotiationEvents.kind, "PROPOSAL"),
          ),
        );
      if (!proposal) notFound();
      if (proposal.actor === access.identity.organizationId)
        throw new AuthError(
          403,
          "Somente a contraparte pode decidir sobre a proposta.",
        );
      const [decision] = await tx
        .select({ id: rfqNegotiationEvents.id })
        .from(rfqNegotiationEvents)
        .where(eq(rfqNegotiationEvents.proposalId, input.proposalId));
      if (decision || !proposal.validUntil || proposal.validUntil <= createdAt)
        throw new AuthError(409, "Esta versão já foi decidida ou expirou.");
      values.proposalId = input.proposalId;
    }
    const [event] = await tx
      .insert(rfqNegotiationEvents)
      .values(values)
      .returning({ id: rfqNegotiationEvents.id });
    await recordAuditEvent(tx, {
      organizationId: access.identity.organizationId,
      actorUserId: access.identity.userId,
      action: `rfq.negotiation.${input.kind.toLowerCase()}`,
      entityType: "rfq_negotiation",
      entityId: event.id,
      source: "API",
      outcome: "SUCCESS",
      correlationId,
    });
    await notifyNegotiation(tx, access, scope, event.id, correlationId);
    return event;
  });
}
