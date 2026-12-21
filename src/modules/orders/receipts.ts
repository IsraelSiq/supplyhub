import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import {
  memberships,
  organizations,
  purchaseOrderDivergences,
  purchaseOrderEvents,
  purchaseOrderItems,
  purchaseOrderReceiptItems,
  purchaseOrderReceipts,
  purchaseOrders,
  users,
} from "@/db/schema";
import { recordAuditEvent } from "@/modules/audit";
import { AuthError } from "@/modules/auth-orgs/errors";
import type { TenantIdentity, Transaction } from "@/modules/auth-orgs/session";
import { companyName, notFound, workflowActor } from "@/modules/rfq/access";
import { appLink, enqueueEmail } from "@/modules/rfq/notifications";
import type { OrderDivergenceReason } from "./input";

export type OrderSide = "buyer" | "supplier";

const RECEIPT_ALLOWED_STATUSES = new Set([
  "SHIPPED",
  "PARTIALLY_RECEIVED",
  "DELIVERED",
]);

function toMilli(value: string | number) {
  return Math.round(Number(value) * 1000);
}

function fromMilli(value: number) {
  return (value / 1000).toFixed(3);
}

async function requireBuyerManagerRole(
  tx: Transaction,
  identity: TenantIdentity,
  message: string,
) {
  const [membership] = await tx
    .select({ role: memberships.role })
    .from(memberships)
    .where(
      and(
        eq(memberships.organizationId, identity.organizationId),
        eq(memberships.userId, identity.userId),
      ),
    );
  if (!membership || !["OWNER", "ADMIN"].includes(membership.role)) {
    throw new AuthError(403, message);
  }
}

export function buildItemReceiptSummary(
  orderItems: Array<{
    id: string;
    descriptionSnapshot: string;
    quantity: string;
    packUnit: string;
  }>,
  receipts: Array<{ id: string; correctsReceiptId: string | null }>,
  receiptItems: Array<{
    receiptId: string;
    purchaseOrderItemId: string;
    acceptedQuantity: string;
    rejectedQuantity: string;
  }>,
  excludeReceiptId?: string,
) {
  const supersededIds = new Set<string>();
  for (const receipt of receipts) {
    if (receipt.correctsReceiptId) supersededIds.add(receipt.correctsReceiptId);
  }
  if (excludeReceiptId) supersededIds.add(excludeReceiptId);

  const acceptedMilliByItem = new Map<string, number>();
  const rejectedMilliByItem = new Map<string, number>();
  for (const item of receiptItems) {
    if (supersededIds.has(item.receiptId)) continue;
    acceptedMilliByItem.set(
      item.purchaseOrderItemId,
      (acceptedMilliByItem.get(item.purchaseOrderItemId) ?? 0) +
        toMilli(item.acceptedQuantity),
    );
    rejectedMilliByItem.set(
      item.purchaseOrderItemId,
      (rejectedMilliByItem.get(item.purchaseOrderItemId) ?? 0) +
        toMilli(item.rejectedQuantity),
    );
  }

  return orderItems.map((item) => {
    const orderedMilli = toMilli(item.quantity);
    const acceptedMilli = acceptedMilliByItem.get(item.id) ?? 0;
    const rejectedMilli = rejectedMilliByItem.get(item.id) ?? 0;
    const remainingMilli = Math.max(0, orderedMilli - acceptedMilli);
    return {
      purchaseOrderItemId: item.id,
      descriptionSnapshot: item.descriptionSnapshot,
      packUnit: item.packUnit,
      orderedQuantity: fromMilli(orderedMilli),
      acceptedQuantity: fromMilli(acceptedMilli),
      rejectedQuantity: fromMilli(rejectedMilli),
      remainingQuantity: fromMilli(remainingMilli),
      excessQuantity: fromMilli(Math.max(0, acceptedMilli - orderedMilli)),
    };
  });
}

export async function readOrderReceipts(
  identity: TenantIdentity,
  side: OrderSide,
  orderId: string,
) {
  return getDb().transaction(async (tx) => {
    const actor = await workflowActor(tx, identity, side, false);
    const [order] = await tx
      .select()
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.id, orderId),
          eq(
            side === "buyer"
              ? purchaseOrders.buyerOrganizationId
              : purchaseOrders.supplierOrganizationId,
            actor.id,
          ),
        ),
      );
    if (!order) notFound();

    const [orderItems, receipts, divergences] = await Promise.all([
      tx
        .select({
          id: purchaseOrderItems.id,
          descriptionSnapshot: purchaseOrderItems.descriptionSnapshot,
          quantity: purchaseOrderItems.quantity,
          packUnit: purchaseOrderItems.packUnit,
        })
        .from(purchaseOrderItems)
        .where(eq(purchaseOrderItems.purchaseOrderId, order.id))
        .orderBy(asc(purchaseOrderItems.descriptionSnapshot)),
      tx
        .select({
          id: purchaseOrderReceipts.id,
          purchaseOrderId: purchaseOrderReceipts.purchaseOrderId,
          receivedAt: purchaseOrderReceipts.receivedAt,
          location: purchaseOrderReceipts.location,
          notes: purchaseOrderReceipts.notes,
          idempotencyKey: purchaseOrderReceipts.idempotencyKey,
          correctsReceiptId: purchaseOrderReceipts.correctsReceiptId,
          correctionReason: purchaseOrderReceipts.correctionReason,
          createdAt: purchaseOrderReceipts.createdAt,
          recordedByUserId: purchaseOrderReceipts.recordedByUserId,
          recordedByName: users.name,
        })
        .from(purchaseOrderReceipts)
        .innerJoin(users, eq(users.id, purchaseOrderReceipts.recordedByUserId))
        .where(eq(purchaseOrderReceipts.purchaseOrderId, order.id))
        .orderBy(
          asc(purchaseOrderReceipts.createdAt),
          asc(purchaseOrderReceipts.id),
        ),
      tx
        .select({
          id: purchaseOrderDivergences.id,
          purchaseOrderId: purchaseOrderDivergences.purchaseOrderId,
          receiptId: purchaseOrderDivergences.receiptId,
          purchaseOrderItemId: purchaseOrderDivergences.purchaseOrderItemId,
          reason: purchaseOrderDivergences.reason,
          quantity: purchaseOrderDivergences.quantity,
          description: purchaseOrderDivergences.description,
          status: purchaseOrderDivergences.status,
          reportedByUserId: purchaseOrderDivergences.reportedByUserId,
          reportedByName: users.name,
          resolvedByUserId: purchaseOrderDivergences.resolvedByUserId,
          resolvedAt: purchaseOrderDivergences.resolvedAt,
          resolutionNotes: purchaseOrderDivergences.resolutionNotes,
          createdAt: purchaseOrderDivergences.createdAt,
          updatedAt: purchaseOrderDivergences.updatedAt,
        })
        .from(purchaseOrderDivergences)
        .innerJoin(
          users,
          eq(users.id, purchaseOrderDivergences.reportedByUserId),
        )
        .where(eq(purchaseOrderDivergences.purchaseOrderId, order.id))
        .orderBy(desc(purchaseOrderDivergences.createdAt)),
    ]);

    const receiptItems = receipts.length
      ? await tx
          .select()
          .from(purchaseOrderReceiptItems)
          .where(
            inArray(
              purchaseOrderReceiptItems.receiptId,
              receipts.map((receipt) => receipt.id),
            ),
          )
      : [];

    const supersededIds = new Set(
      receipts
        .map((receipt) => receipt.correctsReceiptId)
        .filter((value): value is string => Boolean(value)),
    );

    const itemsSummary = buildItemReceiptSummary(
      orderItems,
      receipts,
      receiptItems,
    );

    const [membership] =
      side === "buyer"
        ? await tx
            .select({ role: memberships.role })
            .from(memberships)
            .where(
              and(
                eq(memberships.organizationId, identity.organizationId),
                eq(memberships.userId, identity.userId),
              ),
            )
        : [];
    const canResolveDivergence =
      side === "buyer" &&
      (membership?.role === "OWNER" || membership?.role === "ADMIN");

    return {
      orderId: order.id,
      orderStatus: order.status,
      canResolveDivergence,
      itemsSummary,
      receipts: receipts.map((receipt) => ({
        ...receipt,
        superseded: supersededIds.has(receipt.id),
        items: receiptItems.filter((item) => item.receiptId === receipt.id),
      })),
      divergences,
    };
  });
}

export async function recordOrderReceipt(
  identity: TenantIdentity,
  orderId: string,
  input: {
    receivedAt?: string;
    location: string;
    notes?: string;
    idempotencyKey: string;
    correctsReceiptId?: string;
    correctionReason?: string;
    finalizeOrder?: boolean;
    items: Array<{
      purchaseOrderItemId: string;
      acceptedQuantity: number;
      rejectedQuantity: number;
      rejectionReason?: OrderDivergenceReason;
      excessJustification?: string;
      notes?: string;
    }>;
  },
  correlationId?: string,
) {
  return getDb().transaction(async (tx) => {
    const buyer = await workflowActor(tx, identity, "buyer", true);
    if (input.correctsReceiptId) {
      await requireBuyerManagerRole(
        tx,
        identity,
        "Apenas proprietários ou administradores podem corrigir recebimentos.",
      );
    }

    const [order] = await tx
      .select()
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.id, orderId),
          eq(purchaseOrders.buyerOrganizationId, buyer.id),
        ),
      )
      .for("update");
    if (!order) notFound();

    const [existingReceipt] = await tx
      .select()
      .from(purchaseOrderReceipts)
      .where(
        and(
          eq(purchaseOrderReceipts.purchaseOrderId, order.id),
          eq(purchaseOrderReceipts.idempotencyKey, input.idempotencyKey),
        ),
      );
    if (existingReceipt) {
      const existingItems = await tx
        .select()
        .from(purchaseOrderReceiptItems)
        .where(eq(purchaseOrderReceiptItems.receiptId, existingReceipt.id));
      const existingDivergences = await tx
        .select()
        .from(purchaseOrderDivergences)
        .where(eq(purchaseOrderDivergences.receiptId, existingReceipt.id));
      return {
        receipt: { ...existingReceipt, items: existingItems },
        divergences: existingDivergences,
        orderStatus: order.status,
        replayed: true,
      };
    }

    if (!RECEIPT_ALLOWED_STATUSES.has(order.status)) {
      throw new AuthError(
        409,
        "Recebimentos só podem ser registrados para pedidos enviados ou em recebimento.",
      );
    }

    const seenItemIds = new Set<string>();
    for (const item of input.items) {
      if (seenItemIds.has(item.purchaseOrderItemId)) {
        throw new AuthError(400, "Item duplicado no mesmo recebimento.");
      }
      seenItemIds.add(item.purchaseOrderItemId);
      if (
        !input.correctsReceiptId &&
        item.acceptedQuantity === 0 &&
        item.rejectedQuantity === 0
      ) {
        throw new AuthError(
          422,
          "Informe quantidade aceita ou rejeitada maior que zero.",
        );
      }
    }

    const orderItems = await tx
      .select({
        id: purchaseOrderItems.id,
        descriptionSnapshot: purchaseOrderItems.descriptionSnapshot,
        quantity: purchaseOrderItems.quantity,
        packUnit: purchaseOrderItems.packUnit,
      })
      .from(purchaseOrderItems)
      .where(eq(purchaseOrderItems.purchaseOrderId, order.id));
    const orderItemMap = new Map(orderItems.map((item) => [item.id, item]));
    for (const item of input.items) {
      if (!orderItemMap.has(item.purchaseOrderItemId)) {
        throw new AuthError(404, "Item não pertence a este pedido.");
      }
    }

    const existingReceipts = await tx
      .select({
        id: purchaseOrderReceipts.id,
        correctsReceiptId: purchaseOrderReceipts.correctsReceiptId,
      })
      .from(purchaseOrderReceipts)
      .where(eq(purchaseOrderReceipts.purchaseOrderId, order.id));

    if (input.correctsReceiptId) {
      const targetExists = existingReceipts.some(
        (receipt) => receipt.id === input.correctsReceiptId,
      );
      if (!targetExists) {
        throw new AuthError(404, "Recebimento original não encontrado.");
      }
      const alreadyCorrected = existingReceipts.some(
        (receipt) => receipt.correctsReceiptId === input.correctsReceiptId,
      );
      if (alreadyCorrected) {
        throw new AuthError(409, "Este recebimento já foi corrigido.");
      }
    }

    const existingReceiptItems = existingReceipts.length
      ? await tx
          .select({
            receiptId: purchaseOrderReceiptItems.receiptId,
            purchaseOrderItemId: purchaseOrderReceiptItems.purchaseOrderItemId,
            acceptedQuantity: purchaseOrderReceiptItems.acceptedQuantity,
            rejectedQuantity: purchaseOrderReceiptItems.rejectedQuantity,
          })
          .from(purchaseOrderReceiptItems)
          .where(
            inArray(
              purchaseOrderReceiptItems.receiptId,
              existingReceipts.map((receipt) => receipt.id),
            ),
          )
      : [];

    const baselineSummary = buildItemReceiptSummary(
      orderItems,
      existingReceipts,
      existingReceiptItems,
      input.correctsReceiptId,
    );
    const baselineMap = new Map(
      baselineSummary.map((row) => [row.purchaseOrderItemId, row]),
    );

    const excessByItem = new Map<string, number>();
    for (const item of input.items) {
      const baseline = baselineMap.get(item.purchaseOrderItemId)!;
      const orderedMilli = toMilli(baseline.orderedQuantity);
      const previousAcceptedMilli = toMilli(baseline.acceptedQuantity);
      const newTotalMilli =
        previousAcceptedMilli + toMilli(item.acceptedQuantity);
      if (newTotalMilli > orderedMilli) {
        if (!item.excessJustification) {
          throw new AuthError(
            422,
            "Quantidade recebida acumulada excede a quantidade pedida. Informe uma justificativa de exceção.",
          );
        }
        const previousExcess = Math.max(
          0,
          previousAcceptedMilli - orderedMilli,
        );
        const newExcess = newTotalMilli - orderedMilli;
        const deltaExcess = newExcess - previousExcess;
        if (deltaExcess > 0) {
          excessByItem.set(item.purchaseOrderItemId, deltaExcess);
        }
      }
    }

    const receivedAt = input.receivedAt
      ? new Date(input.receivedAt)
      : new Date();
    const [receipt] = await tx
      .insert(purchaseOrderReceipts)
      .values({
        purchaseOrderId: order.id,
        buyerOrganizationId: buyer.id,
        recordedByUserId: identity.userId,
        receivedAt,
        location: input.location,
        notes: input.notes ?? null,
        idempotencyKey: input.idempotencyKey,
        correctsReceiptId: input.correctsReceiptId ?? null,
        correctionReason: input.correctionReason ?? null,
      })
      .returning();

    const insertedItems = await tx
      .insert(purchaseOrderReceiptItems)
      .values(
        input.items.map((item) => ({
          receiptId: receipt.id,
          purchaseOrderItemId: item.purchaseOrderItemId,
          acceptedQuantity: fromMilli(toMilli(item.acceptedQuantity)),
          rejectedQuantity: fromMilli(toMilli(item.rejectedQuantity)),
          rejectionReason:
            item.rejectedQuantity > 0
              ? (item.rejectionReason ?? "OTHER")
              : null,
          excessJustification: item.excessJustification ?? null,
          notes: item.notes ?? null,
        })),
      )
      .returning();

    const divergenceValues: Array<
      typeof purchaseOrderDivergences.$inferInsert
    > = [];
    for (const item of input.items) {
      if (item.rejectedQuantity > 0) {
        divergenceValues.push({
          purchaseOrderId: order.id,
          receiptId: receipt.id,
          purchaseOrderItemId: item.purchaseOrderItemId,
          reportedByOrganizationId: buyer.id,
          reportedByUserId: identity.userId,
          reason: item.rejectionReason ?? "OTHER",
          quantity: fromMilli(toMilli(item.rejectedQuantity)),
          description:
            item.notes ?? "Itens rejeitados no registro de recebimento.",
        });
      }
      const excessDelta = excessByItem.get(item.purchaseOrderItemId);
      if (excessDelta && excessDelta > 0) {
        divergenceValues.push({
          purchaseOrderId: order.id,
          receiptId: receipt.id,
          purchaseOrderItemId: item.purchaseOrderItemId,
          reportedByOrganizationId: buyer.id,
          reportedByUserId: identity.userId,
          reason: "EXCESS",
          quantity: fromMilli(excessDelta),
          description: item.excessJustification!,
        });
      }
    }

    const createdDivergences = divergenceValues.length
      ? await tx
          .insert(purchaseOrderDivergences)
          .values(divergenceValues)
          .returning()
      : [];

    if (input.correctsReceiptId) {
      await tx
        .update(purchaseOrderDivergences)
        .set({
          status: "WAIVED",
          resolvedByUserId: identity.userId,
          resolvedAt: new Date(),
          resolutionNotes: `Substituída pela correção do recebimento (${input.correctionReason ?? "correção autorizada"}).`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(purchaseOrderDivergences.purchaseOrderId, order.id),
            eq(purchaseOrderDivergences.receiptId, input.correctsReceiptId),
            eq(purchaseOrderDivergences.status, "OPEN"),
          ),
        );
    }

    const allReceipts = [
      ...existingReceipts,
      { id: receipt.id, correctsReceiptId: receipt.correctsReceiptId },
    ];
    const allReceiptItems = [
      ...existingReceiptItems,
      ...insertedItems.map((item) => ({
        receiptId: item.receiptId,
        purchaseOrderItemId: item.purchaseOrderItemId,
        acceptedQuantity: item.acceptedQuantity,
        rejectedQuantity: item.rejectedQuantity,
      })),
    ];
    const updatedSummary = buildItemReceiptSummary(
      orderItems,
      allReceipts,
      allReceiptItems,
    );

    const openDivergences = await tx
      .select({ id: purchaseOrderDivergences.id })
      .from(purchaseOrderDivergences)
      .where(
        and(
          eq(purchaseOrderDivergences.purchaseOrderId, order.id),
          eq(purchaseOrderDivergences.status, "OPEN"),
        ),
      );

    const allFulfilled = updatedSummary.every(
      (row) => toMilli(row.remainingQuantity) === 0,
    );
    let nextOrderStatus = order.status;
    if (
      allFulfilled &&
      openDivergences.length === 0 &&
      input.finalizeOrder !== false
    ) {
      nextOrderStatus = "DELIVERED";
    } else if (
      order.status === "SHIPPED" ||
      (order.status === "DELIVERED" && !allFulfilled)
    ) {
      nextOrderStatus = "PARTIALLY_RECEIVED";
    }

    if (nextOrderStatus !== order.status) {
      await tx
        .update(purchaseOrders)
        .set({ status: nextOrderStatus, updatedAt: new Date() })
        .where(eq(purchaseOrders.id, order.id));
      await tx.insert(purchaseOrderEvents).values({
        purchaseOrderId: order.id,
        actorOrganizationId: buyer.id,
        actorUserId: identity.userId,
        fromStatus: order.status,
        toStatus: nextOrderStatus,
        reason: input.correctionReason ?? input.notes ?? null,
        metadata: { receiptId: receipt.id },
      });
    }

    await recordAuditEvent(tx, {
      organizationId: buyer.id,
      actorUserId: identity.userId,
      action: input.correctsReceiptId
        ? "order.receipt.corrected"
        : "order.receipt.recorded",
      entityType: "purchase_order_receipt",
      entityId: receipt.id,
      outcome: "SUCCESS",
      source: "API",
      correlationId,
      metadata: {
        purchaseOrderId: order.id,
        location: input.location,
        correctsReceiptId: input.correctsReceiptId ?? null,
        divergenceCount: createdDivergences.length,
        orderStatus: nextOrderStatus,
      },
    });

    for (const divergence of createdDivergences) {
      await recordAuditEvent(tx, {
        organizationId: buyer.id,
        actorUserId: identity.userId,
        action: "order.divergence.created",
        entityType: "purchase_order_divergence",
        entityId: divergence.id,
        outcome: "SUCCESS",
        source: "API",
        correlationId,
        metadata: {
          purchaseOrderId: order.id,
          receiptId: receipt.id,
          purchaseOrderItemId: divergence.purchaseOrderItemId,
          reason: divergence.reason,
          quantity: divergence.quantity,
        },
      });
    }

    const [supplier] = await tx
      .select()
      .from(organizations)
      .where(eq(organizations.id, order.supplierOrganizationId));
    if (supplier) {
      await enqueueEmail(tx, supplier.email, {
        type: "ORDER_RECEIPT_RECORDED",
        channel: "EMAIL",
        aggregateType: "purchase_order",
        aggregateId: order.id,
        idempotencyKey: `order-receipt:${receipt.id}`,
        correlationId,
        payload: {
          recipientName: companyName(supplier),
          orderReference: order.id.slice(0, 8).toUpperCase(),
          location: input.location,
          hasDivergences: createdDivergences.length > 0,
          link: appLink(`/fornecedores/pedidos/${order.id}`),
        },
      });
    }

    return {
      receipt: { ...receipt, items: insertedItems },
      divergences: createdDivergences,
      orderStatus: nextOrderStatus,
      replayed: false,
    };
  });
}

export async function reportOrderDivergence(
  identity: TenantIdentity,
  orderId: string,
  input: {
    purchaseOrderItemId: string;
    receiptId?: string;
    reason: OrderDivergenceReason;
    quantity: number;
    description: string;
  },
  correlationId?: string,
) {
  return getDb().transaction(async (tx) => {
    const buyer = await workflowActor(tx, identity, "buyer", true);
    const [order] = await tx
      .select()
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.id, orderId),
          eq(purchaseOrders.buyerOrganizationId, buyer.id),
        ),
      )
      .for("update");
    if (!order) notFound();
    if (!RECEIPT_ALLOWED_STATUSES.has(order.status)) {
      throw new AuthError(
        409,
        "Divergências só podem ser registradas após o envio do pedido.",
      );
    }

    const [item] = await tx
      .select({ id: purchaseOrderItems.id })
      .from(purchaseOrderItems)
      .where(
        and(
          eq(purchaseOrderItems.id, input.purchaseOrderItemId),
          eq(purchaseOrderItems.purchaseOrderId, order.id),
        ),
      );
    if (!item) notFound();

    if (input.receiptId) {
      const [receipt] = await tx
        .select({ id: purchaseOrderReceipts.id })
        .from(purchaseOrderReceipts)
        .where(
          and(
            eq(purchaseOrderReceipts.id, input.receiptId),
            eq(purchaseOrderReceipts.purchaseOrderId, order.id),
          ),
        );
      if (!receipt) notFound();
    }

    const [divergence] = await tx
      .insert(purchaseOrderDivergences)
      .values({
        purchaseOrderId: order.id,
        receiptId: input.receiptId ?? null,
        purchaseOrderItemId: item.id,
        reportedByOrganizationId: buyer.id,
        reportedByUserId: identity.userId,
        reason: input.reason,
        quantity: fromMilli(toMilli(input.quantity)),
        description: input.description,
      })
      .returning();

    await recordAuditEvent(tx, {
      organizationId: buyer.id,
      actorUserId: identity.userId,
      action: "order.divergence.created",
      entityType: "purchase_order_divergence",
      entityId: divergence.id,
      outcome: "SUCCESS",
      source: "API",
      correlationId,
      metadata: {
        purchaseOrderId: order.id,
        purchaseOrderItemId: item.id,
        reason: input.reason,
        quantity: divergence.quantity,
      },
    });

    return divergence;
  });
}

export async function resolveOrderDivergence(
  identity: TenantIdentity,
  orderId: string,
  divergenceId: string,
  input: {
    status: "RESOLVED" | "WAIVED";
    resolutionNotes: string;
  },
  correlationId?: string,
) {
  return getDb().transaction(async (tx) => {
    const buyer = await workflowActor(tx, identity, "buyer", true);
    await requireBuyerManagerRole(
      tx,
      identity,
      "Apenas proprietários ou administradores podem resolver divergências.",
    );

    const [order] = await tx
      .select({ id: purchaseOrders.id })
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.id, orderId),
          eq(purchaseOrders.buyerOrganizationId, buyer.id),
        ),
      )
      .for("update");
    if (!order) notFound();

    const [divergence] = await tx
      .select()
      .from(purchaseOrderDivergences)
      .where(
        and(
          eq(purchaseOrderDivergences.id, divergenceId),
          eq(purchaseOrderDivergences.purchaseOrderId, order.id),
        ),
      )
      .for("update");
    if (!divergence) notFound();
    if (divergence.status !== "OPEN") {
      throw new AuthError(409, "Esta divergência já foi encerrada.");
    }

    const now = new Date();
    const [updated] = await tx
      .update(purchaseOrderDivergences)
      .set({
        status: input.status,
        resolvedByUserId: identity.userId,
        resolvedAt: now,
        resolutionNotes: input.resolutionNotes,
        updatedAt: now,
      })
      .where(eq(purchaseOrderDivergences.id, divergence.id))
      .returning();

    await recordAuditEvent(tx, {
      organizationId: buyer.id,
      actorUserId: identity.userId,
      action: "order.divergence.resolved",
      entityType: "purchase_order_divergence",
      entityId: updated.id,
      outcome: "SUCCESS",
      source: "API",
      correlationId,
      metadata: {
        purchaseOrderId: order.id,
        status: input.status,
      },
    });

    return updated;
  });
}
