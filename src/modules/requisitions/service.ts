import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/db";
import {
  canonicalProducts,
  purchaseRequisitionEvents,
  purchaseRequisitionItems,
  purchaseRequisitions,
  rfqItems,
  rfqs,
  users,
} from "@/db/schema";
import { recordAuditEvent } from "@/modules/audit";
import { AuthError } from "@/modules/auth-orgs/errors";
import type { TenantIdentity, Transaction } from "@/modules/auth-orgs/session";
import { normalizeCep, stateFromCep } from "@/modules/catalog/coverage";
import { notFound } from "@/modules/rfq/access";
import { appLink, enqueueEmail } from "@/modules/rfq/notifications";
import {
  canApproveRequisitionRole,
  canWriteRequisitionRole,
  checkSelfApprovalAllowed,
  requisitionActor,
} from "./access";
import type {
  CancelRequisitionInput,
  CreateRequisitionInput,
  RequisitionDecisionInput,
  RequisitionItemInput,
  RequisitionStatus,
  UpdateRequisitionInput,
} from "./input";

const URGENCY_LABELS = {
  LOW: "Baixa",
  NORMAL: "Normal",
  HIGH: "Alta",
  URGENT: "Urgente",
} as const;

type ResolvedItem = {
  productId: string | null;
  description: string;
  specifications: string | null;
  quantity: string;
  unit: (typeof canonicalProducts.$inferSelect)["baseUnit"];
  position: number;
};

async function resolveRequisitionItems(
  tx: Transaction,
  rawItems: RequisitionItemInput[],
): Promise<ResolvedItem[]> {
  const productIds = [
    ...new Set(
      rawItems
        .map((item) => item.productId)
        .filter((id): id is string => Boolean(id)),
    ),
  ];

  const seenProducts = new Set<string>();
  for (const item of rawItems) {
    if (!item.productId) continue;
    if (seenProducts.has(item.productId)) {
      throw new AuthError(
        400,
        "Não repita o mesmo produto de catálogo na requisição; ajuste a quantidade.",
      );
    }
    seenProducts.add(item.productId);
  }

  const catalogById = new Map<
    string,
    {
      name: string;
      baseUnit: (typeof canonicalProducts.$inferSelect)["baseUnit"];
    }
  >();
  if (productIds.length > 0) {
    const rows = await tx
      .select({
        id: canonicalProducts.id,
        name: canonicalProducts.name,
        baseUnit: canonicalProducts.baseUnit,
      })
      .from(canonicalProducts)
      .where(inArray(canonicalProducts.id, productIds));
    for (const row of rows) {
      catalogById.set(row.id, { name: row.name, baseUnit: row.baseUnit });
    }
    if (catalogById.size !== productIds.length) {
      throw new AuthError(400, "Produto de catálogo não encontrado.");
    }
  }

  return rawItems.map((item, position) => {
    if (item.productId) {
      const product = catalogById.get(item.productId)!;
      if (item.unit && item.unit !== product.baseUnit) {
        throw new AuthError(
          400,
          `A unidade do produto ${product.name} deve ser ${product.baseUnit}.`,
        );
      }
      return {
        productId: item.productId,
        description: item.description?.trim() || product.name,
        specifications: item.specifications ?? null,
        quantity: item.quantity.toFixed(3),
        unit: product.baseUnit,
        position,
      };
    }
    return {
      productId: null,
      description: item.description!.trim(),
      specifications: item.specifications ?? null,
      quantity: item.quantity.toFixed(3),
      unit: item.unit ?? "UN",
      position,
    };
  });
}

function buildConvertedRfqNotes(requisition: {
  justification: string;
  costCenter: string | null;
  urgency: keyof typeof URGENCY_LABELS;
}) {
  const parts = [
    `Origem: Requisição interna de compra`,
    `Urgência: ${URGENCY_LABELS[requisition.urgency]}`,
  ];
  if (requisition.costCenter) {
    parts.push(`Centro de custo: ${requisition.costCenter}`);
  }
  parts.push(`Justificativa: ${requisition.justification}`);
  return parts.join(" · ").slice(0, 2000);
}

export async function listRequisitions(
  identity: TenantIdentity,
  filter?: { status?: RequisitionStatus },
) {
  return getDb().transaction(async (tx) => {
    const actor = await requisitionActor(tx, identity, "read");
    const conditions = [
      eq(purchaseRequisitions.organizationId, actor.company.id),
    ];
    if (filter?.status) {
      conditions.push(eq(purchaseRequisitions.status, filter.status));
    }

    const rows = await tx
      .select({
        id: purchaseRequisitions.id,
        title: purchaseRequisitions.title,
        justification: purchaseRequisitions.justification,
        costCenter: purchaseRequisitions.costCenter,
        urgency: purchaseRequisitions.urgency,
        status: purchaseRequisitions.status,
        requesterUserId: purchaseRequisitions.requesterUserId,
        requesterName: users.name,
        submittedAt: purchaseRequisitions.submittedAt,
        decidedAt: purchaseRequisitions.decidedAt,
        convertedRfqId: purchaseRequisitions.convertedRfqId,
        createdAt: purchaseRequisitions.createdAt,
        updatedAt: purchaseRequisitions.updatedAt,
        itemCount: sql<number>`(
          SELECT count(*)::int
          FROM purchase_requisition_items AS item
          WHERE item.requisition_id = ${purchaseRequisitions.id}
        )`,
      })
      .from(purchaseRequisitions)
      .innerJoin(users, eq(users.id, purchaseRequisitions.requesterUserId))
      .where(and(...conditions))
      .orderBy(desc(purchaseRequisitions.createdAt));

    return {
      requisitions: rows,
      capabilities: {
        canCreate: canWriteRequisitionRole(actor.role),
        canApprove: canApproveRequisitionRole(actor.role),
      },
    };
  });
}

export async function getRequisition(identity: TenantIdentity, id: string) {
  return getDb().transaction(async (tx) => {
    const actor = await requisitionActor(tx, identity, "read");
    const [requisition] = await tx
      .select()
      .from(purchaseRequisitions)
      .where(
        and(
          eq(purchaseRequisitions.id, id),
          eq(purchaseRequisitions.organizationId, actor.company.id),
        ),
      );
    if (!requisition) notFound();

    const items = await tx
      .select()
      .from(purchaseRequisitionItems)
      .where(eq(purchaseRequisitionItems.requisitionId, requisition.id))
      .orderBy(asc(purchaseRequisitionItems.position));

    const events = await tx
      .select({
        id: purchaseRequisitionEvents.id,
        eventType: purchaseRequisitionEvents.eventType,
        fromStatus: purchaseRequisitionEvents.fromStatus,
        toStatus: purchaseRequisitionEvents.toStatus,
        reason: purchaseRequisitionEvents.reason,
        metadata: purchaseRequisitionEvents.metadata,
        createdAt: purchaseRequisitionEvents.createdAt,
        actorUserId: purchaseRequisitionEvents.actorUserId,
        actorName: users.name,
      })
      .from(purchaseRequisitionEvents)
      .leftJoin(users, eq(users.id, purchaseRequisitionEvents.actorUserId))
      .where(eq(purchaseRequisitionEvents.requisitionId, requisition.id))
      .orderBy(
        asc(purchaseRequisitionEvents.createdAt),
        asc(purchaseRequisitionEvents.id),
      );

    const userIds = [
      requisition.requesterUserId,
      ...(requisition.decidedByUserId ? [requisition.decidedByUserId] : []),
    ];
    const people = await tx
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, userIds));
    const nameById = new Map(people.map((person) => [person.id, person.name]));

    const canWrite = canWriteRequisitionRole(actor.role);
    const canApproveRole = canApproveRequisitionRole(actor.role);
    const selfCheck = canApproveRole
      ? await checkSelfApprovalAllowed(
          tx,
          actor.company.id,
          requisition.id,
          identity.userId,
          actor.role,
          requisition.requesterUserId,
        )
      : { allowed: false, soloOwnerOverride: false };

    const isEditableStatus =
      requisition.status === "DRAFT" || requisition.status === "REJECTED";
    const isPending = requisition.status === "PENDING_APPROVAL";

    let convertedRfqStatus: (typeof rfqs.$inferSelect)["status"] | null = null;
    if (requisition.convertedRfqId) {
      const [convertedRfq] = await tx
        .select({ status: rfqs.status })
        .from(rfqs)
        .where(
          and(
            eq(rfqs.id, requisition.convertedRfqId),
            eq(rfqs.buyerOrganizationId, actor.company.id),
          ),
        );
      convertedRfqStatus = convertedRfq?.status ?? null;
    }

    return {
      requisition: {
        ...requisition,
        convertedRfqStatus,
        requesterName: nameById.get(requisition.requesterUserId) ?? "Usuário",
        decidedByName: requisition.decidedByUserId
          ? (nameById.get(requisition.decidedByUserId) ?? "Usuário")
          : null,
      },
      items,
      events,
      capabilities: {
        canEdit: canWrite && isEditableStatus,
        canSubmit: canWrite && isEditableStatus,
        canApprove: canApproveRole && isPending && selfCheck.allowed,
        canReject: canApproveRole && isPending,
        selfApprovalBlocked: canApproveRole && isPending && !selfCheck.allowed,
        canConvert: canWrite && requisition.status === "APPROVED",
        canCancel:
          canWrite &&
          requisition.status !== "CONVERTED" &&
          requisition.status !== "CANCELLED",
      },
    };
  });
}

export async function createRequisition(
  identity: TenantIdentity,
  input: CreateRequisitionInput,
  correlationId?: string,
) {
  return getDb().transaction(async (tx) => {
    const actor = await requisitionActor(tx, identity, "write");
    const items = await resolveRequisitionItems(tx, input.items);
    const now = new Date();
    const deliveryCep = input.deliveryCep ?? null;
    const deliveryState =
      input.deliveryState ??
      (deliveryCep ? (stateFromCep(deliveryCep) ?? null) : null);
    const status = input.submit ? "PENDING_APPROVAL" : "DRAFT";

    const [created] = await tx
      .insert(purchaseRequisitions)
      .values({
        organizationId: actor.company.id,
        requesterUserId: identity.userId,
        title: input.title,
        justification: input.justification,
        costCenter: input.costCenter ?? null,
        urgency: input.urgency,
        status,
        deliveryCep,
        deliveryState,
        deliveryCity: input.deliveryCity ?? null,
        submittedAt: input.submit ? now : null,
      })
      .returning();

    await tx.insert(purchaseRequisitionItems).values(
      items.map((item) => ({
        ...item,
        requisitionId: created.id,
      })),
    );

    await tx.insert(purchaseRequisitionEvents).values({
      requisitionId: created.id,
      organizationId: actor.company.id,
      actorUserId: identity.userId,
      eventType: "CREATED",
      fromStatus: null,
      toStatus: "DRAFT",
      metadata: { itemCount: items.length, urgency: input.urgency },
      createdAt: now,
    });

    if (input.submit) {
      await tx.insert(purchaseRequisitionEvents).values({
        requisitionId: created.id,
        organizationId: actor.company.id,
        actorUserId: identity.userId,
        eventType: "SUBMITTED",
        fromStatus: "DRAFT",
        toStatus: "PENDING_APPROVAL",
        metadata: { itemCount: items.length },
        createdAt: new Date(now.getTime() + 1),
      });
    }

    await recordAuditEvent(tx, {
      organizationId: actor.company.id,
      actorUserId: identity.userId,
      action: input.submit
        ? "purchase_requisition.submitted"
        : "purchase_requisition.created",
      entityType: "purchase_requisition",
      entityId: created.id,
      outcome: "SUCCESS",
      source: "API",
      correlationId,
      metadata: {
        status,
        urgency: input.urgency,
        hasCostCenter: Boolean(input.costCenter),
        itemCount: items.length,
      },
    });

    return { id: created.id, status: created.status };
  });
}

export async function updateRequisition(
  identity: TenantIdentity,
  id: string,
  input: UpdateRequisitionInput,
  correlationId?: string,
) {
  return getDb().transaction(async (tx) => {
    const actor = await requisitionActor(tx, identity, "write");
    const [existing] = await tx
      .select()
      .from(purchaseRequisitions)
      .where(
        and(
          eq(purchaseRequisitions.id, id),
          eq(purchaseRequisitions.organizationId, actor.company.id),
        ),
      )
      .for("update");
    if (!existing) notFound();

    if (existing.status !== "DRAFT" && existing.status !== "REJECTED") {
      throw new AuthError(
        409,
        "Apenas requisições em rascunho ou rejeitadas podem ser editadas.",
      );
    }

    const items = await resolveRequisitionItems(tx, input.items);
    const now = new Date();
    const deliveryCep = input.deliveryCep ?? null;
    const deliveryState =
      input.deliveryState ??
      (deliveryCep ? (stateFromCep(deliveryCep) ?? null) : null);

    await tx
      .update(purchaseRequisitions)
      .set({
        title: input.title,
        justification: input.justification,
        costCenter: input.costCenter ?? null,
        urgency: input.urgency,
        status: "DRAFT",
        deliveryCep,
        deliveryState,
        deliveryCity: input.deliveryCity ?? null,
        updatedAt: now,
      })
      .where(eq(purchaseRequisitions.id, existing.id));

    await tx
      .delete(purchaseRequisitionItems)
      .where(eq(purchaseRequisitionItems.requisitionId, existing.id));
    await tx.insert(purchaseRequisitionItems).values(
      items.map((item) => ({
        ...item,
        requisitionId: existing.id,
      })),
    );

    await tx.insert(purchaseRequisitionEvents).values({
      requisitionId: existing.id,
      organizationId: actor.company.id,
      actorUserId: identity.userId,
      eventType: "UPDATED",
      fromStatus: existing.status,
      toStatus: "DRAFT",
      metadata: { itemCount: items.length, urgency: input.urgency },
    });

    await recordAuditEvent(tx, {
      organizationId: actor.company.id,
      actorUserId: identity.userId,
      action: "purchase_requisition.updated",
      entityType: "purchase_requisition",
      entityId: existing.id,
      outcome: "SUCCESS",
      source: "API",
      correlationId,
      metadata: {
        fromStatus: existing.status,
        toStatus: "DRAFT",
        itemCount: items.length,
      },
    });

    return { id: existing.id, status: "DRAFT" as const };
  });
}

export async function submitRequisition(
  identity: TenantIdentity,
  id: string,
  correlationId?: string,
) {
  return getDb().transaction(async (tx) => {
    const actor = await requisitionActor(tx, identity, "write");
    const [existing] = await tx
      .select()
      .from(purchaseRequisitions)
      .where(
        and(
          eq(purchaseRequisitions.id, id),
          eq(purchaseRequisitions.organizationId, actor.company.id),
        ),
      )
      .for("update");
    if (!existing) notFound();

    if (existing.status === "PENDING_APPROVAL") {
      return {
        id: existing.id,
        status: existing.status,
        idempotent: true,
      };
    }

    if (existing.status !== "DRAFT" && existing.status !== "REJECTED") {
      throw new AuthError(
        409,
        "Apenas requisições em rascunho ou rejeitadas podem ser enviadas para aprovação.",
      );
    }

    const [{ count }] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(purchaseRequisitionItems)
      .where(eq(purchaseRequisitionItems.requisitionId, existing.id));
    if (!count) {
      throw new AuthError(400, "Adicione pelo menos um item antes de enviar.");
    }

    const now = new Date();
    await tx
      .update(purchaseRequisitions)
      .set({
        status: "PENDING_APPROVAL",
        submittedAt: now,
        updatedAt: now,
      })
      .where(eq(purchaseRequisitions.id, existing.id));

    await tx.insert(purchaseRequisitionEvents).values({
      requisitionId: existing.id,
      organizationId: actor.company.id,
      actorUserId: identity.userId,
      eventType: "SUBMITTED",
      fromStatus: existing.status,
      toStatus: "PENDING_APPROVAL",
      metadata: { itemCount: count },
    });

    await recordAuditEvent(tx, {
      organizationId: actor.company.id,
      actorUserId: identity.userId,
      action: "purchase_requisition.submitted",
      entityType: "purchase_requisition",
      entityId: existing.id,
      outcome: "SUCCESS",
      source: "API",
      correlationId,
      metadata: { fromStatus: existing.status, itemCount: count },
    });

    return {
      id: existing.id,
      status: "PENDING_APPROVAL" as const,
      idempotent: false,
    };
  });
}

export async function decideRequisition(
  identity: TenantIdentity,
  id: string,
  input: RequisitionDecisionInput,
  correlationId?: string,
) {
  const result = await getDb().transaction(async (tx) => {
    const actor = await requisitionActor(tx, identity, "read");

    const [existing] = await tx
      .select()
      .from(purchaseRequisitions)
      .where(
        and(
          eq(purchaseRequisitions.id, id),
          eq(purchaseRequisitions.organizationId, actor.company.id),
        ),
      )
      .for("update");
    if (!existing) notFound();

    if (!canApproveRequisitionRole(actor.role)) {
      return {
        denied: true as const,
        organizationId: actor.company.id,
        requisitionId: existing.id,
        status: 403,
        code: "APPROVAL_ROLE_REQUIRED",
        message:
          "Apenas proprietários e administradores podem aprovar ou rejeitar requisições.",
        reason: "role_not_authorized",
      };
    }

    const targetStatus = input.decision === "APPROVE" ? "APPROVED" : "REJECTED";
    let soloOwnerOverride = false;

    if (input.decision === "APPROVE") {
      const selfCheck = await checkSelfApprovalAllowed(
        tx,
        actor.company.id,
        existing.id,
        identity.userId,
        actor.role,
        existing.requesterUserId,
      );
      if (!selfCheck.allowed) {
        return {
          denied: true as const,
          organizationId: actor.company.id,
          requisitionId: existing.id,
          status: 403,
          code: "SELF_APPROVAL_FORBIDDEN",
          message:
            "O solicitante não pode aprovar a própria requisição quando há outros aprovadores na organização.",
          reason: "self_approval_forbidden",
        };
      }
      soloOwnerOverride = selfCheck.soloOwnerOverride;
    }

    if (existing.status === targetStatus) {
      return {
        denied: false as const,
        id: existing.id,
        status: existing.status,
        decidedByUserId: existing.decidedByUserId,
        decidedAt: existing.decidedAt,
        decisionReason: existing.decisionReason,
        idempotent: true,
      };
    }

    if (existing.status !== "PENDING_APPROVAL") {
      throw new AuthError(
        409,
        "Apenas requisições pendentes de aprovação podem receber decisão.",
      );
    }

    const now = new Date();
    const decisionReason = input.reason ?? null;

    await tx
      .update(purchaseRequisitions)
      .set({
        status: targetStatus,
        decidedByUserId: identity.userId,
        decidedAt: now,
        decisionReason,
        updatedAt: now,
      })
      .where(eq(purchaseRequisitions.id, existing.id));

    const [event] = await tx
      .insert(purchaseRequisitionEvents)
      .values({
        requisitionId: existing.id,
        organizationId: actor.company.id,
        actorUserId: identity.userId,
        eventType: targetStatus,
        fromStatus: "PENDING_APPROVAL",
        toStatus: targetStatus,
        reason: decisionReason,
        metadata: {
          soloOwnerOverride,
        },
      })
      .returning({ id: purchaseRequisitionEvents.id });

    const [requester] = await tx
      .select({ name: users.name, email: users.email })
      .from(users)
      .where(eq(users.id, existing.requesterUserId));

    if (requester?.email) {
      let link: string | null = null;
      try {
        link = appLink(`/requisicoes/${existing.id}`);
      } catch {
        link = null;
      }
      if (link) {
        if (targetStatus === "APPROVED") {
          await enqueueEmail(tx, requester.email, {
            type: "REQUISITION_APPROVED",
            aggregateType: "purchase_requisition",
            aggregateId: existing.id,
            channel: "EMAIL",
            idempotencyKey: `purchase-requisition:${existing.id}:approved:${event.id}`,
            correlationId,
            payload: {
              requesterName: requester.name,
              approverName: actor.userName,
              requisitionTitle: existing.title,
              link,
            },
          });
        } else {
          await enqueueEmail(tx, requester.email, {
            type: "REQUISITION_REJECTED",
            aggregateType: "purchase_requisition",
            aggregateId: existing.id,
            channel: "EMAIL",
            idempotencyKey: `purchase-requisition:${existing.id}:rejected:${event.id}`,
            correlationId,
            payload: {
              requesterName: requester.name,
              approverName: actor.userName,
              requisitionTitle: existing.title,
              reason: decisionReason!,
              link,
            },
          });
        }
      }
    }

    await recordAuditEvent(tx, {
      organizationId: actor.company.id,
      actorUserId: identity.userId,
      action:
        targetStatus === "APPROVED"
          ? "purchase_requisition.approved"
          : "purchase_requisition.rejected",
      entityType: "purchase_requisition",
      entityId: existing.id,
      outcome: "SUCCESS",
      source: "API",
      correlationId,
      metadata: {
        decision: input.decision,
        soloOwnerOverride,
        hasReason: Boolean(decisionReason),
      },
    });

    return {
      denied: false as const,
      id: existing.id,
      status: targetStatus,
      decidedByUserId: identity.userId,
      decidedAt: now,
      decisionReason,
      idempotent: false,
    };
  });

  if (result.denied) {
    await recordAuditEvent(getDb(), {
      organizationId: result.organizationId,
      actorUserId: identity.userId,
      action: "purchase_requisition.decision_denied",
      entityType: "purchase_requisition",
      entityId: result.requisitionId,
      outcome: "DENIED",
      source: "API",
      correlationId,
      metadata: {
        decision: input.decision,
        reason: result.reason,
      },
    });
    throw new AuthError(result.status, result.message, result.code);
  }

  return {
    id: result.id,
    status: result.status,
    decidedByUserId: result.decidedByUserId,
    decidedAt: result.decidedAt,
    decisionReason: result.decisionReason,
    idempotent: result.idempotent,
  };
}

export async function cancelRequisition(
  identity: TenantIdentity,
  id: string,
  input: CancelRequisitionInput,
  correlationId?: string,
) {
  return getDb().transaction(async (tx) => {
    const actor = await requisitionActor(tx, identity, "write");
    const [existing] = await tx
      .select()
      .from(purchaseRequisitions)
      .where(
        and(
          eq(purchaseRequisitions.id, id),
          eq(purchaseRequisitions.organizationId, actor.company.id),
        ),
      )
      .for("update");
    if (!existing) notFound();

    if (existing.status === "CANCELLED") {
      return { id: existing.id, status: existing.status, idempotent: true };
    }
    if (existing.status === "CONVERTED") {
      throw new AuthError(
        409,
        "Não é possível cancelar uma requisição já convertida em cotação.",
      );
    }

    const now = new Date();
    await tx
      .update(purchaseRequisitions)
      .set({ status: "CANCELLED", updatedAt: now })
      .where(eq(purchaseRequisitions.id, existing.id));

    await tx.insert(purchaseRequisitionEvents).values({
      requisitionId: existing.id,
      organizationId: actor.company.id,
      actorUserId: identity.userId,
      eventType: "CANCELLED",
      fromStatus: existing.status,
      toStatus: "CANCELLED",
      reason: input.reason ?? null,
    });

    await recordAuditEvent(tx, {
      organizationId: actor.company.id,
      actorUserId: identity.userId,
      action: "purchase_requisition.cancelled",
      entityType: "purchase_requisition",
      entityId: existing.id,
      outcome: "SUCCESS",
      source: "API",
      correlationId,
      metadata: {
        fromStatus: existing.status,
        hasReason: Boolean(input.reason),
      },
    });

    return {
      id: existing.id,
      status: "CANCELLED" as const,
      idempotent: false,
    };
  });
}

export async function convertRequisitionToRfq(
  identity: TenantIdentity,
  id: string,
  correlationId?: string,
) {
  return getDb().transaction(async (tx) => {
    const actor = await requisitionActor(tx, identity, "write");
    const [existing] = await tx
      .select()
      .from(purchaseRequisitions)
      .where(
        and(
          eq(purchaseRequisitions.id, id),
          eq(purchaseRequisitions.organizationId, actor.company.id),
        ),
      )
      .for("update");
    if (!existing) notFound();

    if (existing.status === "CONVERTED" && existing.convertedRfqId) {
      return {
        requisitionId: existing.id,
        rfqId: existing.convertedRfqId,
        idempotent: true,
      };
    }

    if (existing.status !== "APPROVED") {
      throw new AuthError(
        409,
        "Apenas requisições aprovadas podem ser convertidas em cotação.",
      );
    }

    const deliveryCep = normalizeCep(
      existing.deliveryCep ?? actor.company.cep ?? undefined,
    );
    if (!deliveryCep) {
      throw new AuthError(
        400,
        "Informe um CEP de entrega na requisição ou no perfil da empresa antes de converter em cotação.",
      );
    }
    const usesCompanyCep =
      !existing.deliveryCep ||
      deliveryCep === normalizeCep(actor.company.cep ?? undefined);
    const deliveryState =
      existing.deliveryState ??
      stateFromCep(deliveryCep) ??
      (usesCompanyCep ? (actor.company.state ?? null) : null);
    const deliveryCity =
      existing.deliveryCity ??
      (usesCompanyCep ? (actor.company.city ?? null) : null);

    const items = await tx
      .select()
      .from(purchaseRequisitionItems)
      .where(eq(purchaseRequisitionItems.requisitionId, existing.id))
      .orderBy(asc(purchaseRequisitionItems.position));

    if (!items.length) {
      throw new AuthError(400, "A requisição não possui itens para conversão.");
    }

    const now = new Date();
    const [draft] = await tx
      .insert(rfqs)
      .values({
        buyerOrganizationId: actor.company.id,
        createdByUserId: identity.userId,
        title: existing.title.slice(0, 120),
        status: "DRAFT",
        deliveryCep,
        deliveryState,
        deliveryCity,
        notes: buildConvertedRfqNotes(existing),
      })
      .returning({ id: rfqs.id });

    await tx.insert(rfqItems).values(
      items.map((item, position) => ({
        rfqId: draft.id,
        productId: item.productId,
        description: item.description,
        quantity: item.quantity,
        unit: item.unit,
        notes: item.specifications,
        position,
      })),
    );

    await tx
      .update(purchaseRequisitions)
      .set({
        status: "CONVERTED",
        convertedRfqId: draft.id,
        convertedAt: now,
        updatedAt: now,
      })
      .where(eq(purchaseRequisitions.id, existing.id));

    await tx.insert(purchaseRequisitionEvents).values({
      requisitionId: existing.id,
      organizationId: actor.company.id,
      actorUserId: identity.userId,
      eventType: "CONVERTED_TO_RFQ",
      fromStatus: "APPROVED",
      toStatus: "CONVERTED",
      metadata: { rfqId: draft.id, itemCount: items.length },
    });

    await recordAuditEvent(tx, {
      organizationId: actor.company.id,
      actorUserId: identity.userId,
      action: "purchase_requisition.converted",
      entityType: "purchase_requisition",
      entityId: existing.id,
      outcome: "SUCCESS",
      source: "API",
      correlationId,
      metadata: { rfqId: draft.id, itemCount: items.length },
    });

    return {
      requisitionId: existing.id,
      rfqId: draft.id,
      idempotent: false,
    };
  });
}
