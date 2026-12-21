import { and, asc, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { organizations, rfqInvites, rfqItems, rfqs } from "@/db/schema";
import { recordAuditEvent } from "@/modules/audit";
import { AuthError } from "@/modules/auth-orgs/errors";
import type { TenantIdentity } from "@/modules/auth-orgs/session";
import {
  buildEventWhatsAppLink,
  createDrizzleMagicTokenStore,
  MagicTokenService,
} from "@/modules/notifications";
import { companyName, notFound, workflowActor } from "./access";
import type { SendInput } from "./input";
import { matchSuppliers, supplierCap } from "./matching";
import {
  appLink,
  enqueueEmail,
  listRfqFailedDeliveryCounts,
} from "./notifications";

export async function sendRfq(
  identity: TenantIdentity,
  input: SendInput,
  correlationId?: string,
) {
  const now = new Date();
  if (input.deadlineAt <= now)
    throw new AuthError(400, "O prazo deve estar no futuro.");
  const secret = process.env.NOTIFICATIONS_MAGIC_SECRET;
  if (!secret || !/^[0-9a-f]{64}$/i.test(secret))
    throw new AuthError(503, "Entrega de links mágicos não configurada.");
  appLink("/");
  return getDb().transaction(async (tx) => {
    const buyer = await workflowActor(tx, identity, "buyer", true);
    const { items, location, suppliers } = await matchSuppliers(
      tx,
      buyer.id,
      input,
    );
    const maxSuppliers = supplierCap();
    const requested = new Set(input.supplierIds);
    const selected =
      input.mode === "BROADCAST"
        ? suppliers.slice(0, maxSuppliers)
        : suppliers.filter((supplier) => requested.has(supplier.id));
    if (
      !selected.length ||
      selected.length > maxSuppliers ||
      (input.mode === "TARGETED" && requested.size !== selected.length)
    )
      throw new AuthError(
        400,
        `Escolha de 1 a ${maxSuppliers} fornecedores elegíveis.`,
      );
    const fields = {
      buyerOrganizationId: buyer.id,
      createdByUserId: identity.userId,
      title: input.title,
      notes: input.notes,
      mode: input.mode,
      status: "OPEN" as const,
      maxSuppliers,
      deliveryCep: input.cep,
      deliveryState: location.state,
      deliveryCity: location.city,
      deadlineAt: input.deadlineAt,
      sentAt: now,
    };
    const [rfq] = input.draftId
      ? await tx
          .update(rfqs)
          .set({ ...fields, updatedAt: now })
          .where(
            and(
              eq(rfqs.id, input.draftId),
              eq(rfqs.buyerOrganizationId, buyer.id),
              eq(rfqs.status, "DRAFT"),
            ),
          )
          .returning({ id: rfqs.id })
      : await tx.insert(rfqs).values(fields).returning({ id: rfqs.id });
    if (!rfq) notFound();
    if (input.draftId)
      await tx.delete(rfqItems).where(eq(rfqItems.rfqId, rfq.id));
    await tx.insert(rfqItems).values(
      items.map(
        ({ productId, description, notes, quantity, unit, position }) => ({
          productId,
          description,
          notes,
          quantity,
          unit,
          position,
          rfqId: rfq.id,
        }),
      ),
    );
    const tokens = new MagicTokenService(
      createDrizzleMagicTokenStore(tx, correlationId),
    );
    const invites = [];
    for (const supplier of selected) {
      const [invite] = await tx
        .insert(rfqInvites)
        .values({
          rfqId: rfq.id,
          supplierOrganizationId: supplier.id,
        })
        .returning({ id: rfqInvites.id });
      const { token } = await tokens.issueDeliveryToken(invite.id, secret);
      const payload = {
        buyerName: companyName(buyer),
        supplierName: companyName(supplier),
        itemCount: items.length,
      };
      const queuedEmail = await enqueueEmail(tx, supplier.email, {
        type: "RFQ_INVITE_SENT",
        aggregateType: "rfq_invite",
        aggregateId: invite.id,
        channel: "EMAIL",
        idempotencyKey: `rfq-invite:${invite.id}`,
        correlationId,
        payload: { ...payload, inviteId: invite.id },
      });
      const event = {
        type: "RFQ_INVITE_SENT" as const,
        payload: { ...payload, link: appLink(`/responder/${token}`) },
      };
      let whatsAppUrl: string;
      try {
        whatsAppUrl = buildEventWhatsAppLink(event, supplier.phone);
      } catch {
        whatsAppUrl = buildEventWhatsAppLink(event);
      }
      invites.push({
        supplierName: companyName(supplier),
        whatsAppUrl,
        emailQueued: Boolean(queuedEmail),
      });
    }
    await recordAuditEvent(tx, {
      organizationId: buyer.id,
      actorUserId: identity.userId,
      action: "rfq.sent",
      entityType: "rfq",
      entityId: rfq.id,
      outcome: "SUCCESS",
      source: "API",
      correlationId,
      metadata: {
        mode: input.mode,
        supplierCount: selected.length,
        itemCount: items.length,
      },
    });
    return { id: rfq.id, invites };
  });
}

export function listRfqs(identity: TenantIdentity) {
  return getDb().transaction(async (tx) => {
    const buyer = await workflowActor(tx, identity, "buyer");
    const rows = await tx
      .select()
      .from(rfqs)
      .where(eq(rfqs.buyerOrganizationId, buyer.id))
      .orderBy(desc(rfqs.createdAt));
    const failedCounts = await listRfqFailedDeliveryCounts(
      tx,
      rows.map((row) => row.id),
    );
    return rows.map((row) => ({
      ...row,
      failedDeliveryCount: failedCounts[row.id] ?? 0,
    }));
  });
}

export function listSupplierInvites(identity: TenantIdentity) {
  return getDb().transaction(async (tx) => {
    const supplier = await workflowActor(tx, identity, "supplier");
    const rows = await tx
      .select({
        id: rfqInvites.id,
        status: rfqInvites.status,
        title: rfqs.title,
        deadlineAt: rfqs.deadlineAt,
        rfqStatus: rfqs.status,
        legalName: organizations.legalName,
        tradeName: organizations.tradeName,
      })
      .from(rfqInvites)
      .innerJoin(rfqs, eq(rfqs.id, rfqInvites.rfqId))
      .innerJoin(organizations, eq(organizations.id, rfqs.buyerOrganizationId))
      .where(eq(rfqInvites.supplierOrganizationId, supplier.id))
      .orderBy(desc(rfqInvites.createdAt));
    return rows.map(({ legalName, tradeName, ...row }) => ({
      ...row,
      buyerName: companyName({ legalName, tradeName }),
    }));
  });
}

export async function buyerBasket(identity: TenantIdentity, id: string) {
  return getDb().transaction(async (tx) => {
    const buyer = await workflowActor(tx, identity, "buyer");
    const [rfq] = await tx
      .select()
      .from(rfqs)
      .where(and(eq(rfqs.id, id), eq(rfqs.buyerOrganizationId, buyer.id)));
    if (!rfq) notFound();
    const items = await tx
      .select()
      .from(rfqItems)
      .where(eq(rfqItems.rfqId, rfq.id))
      .orderBy(asc(rfqItems.position));
    return { rfq, items };
  });
}
