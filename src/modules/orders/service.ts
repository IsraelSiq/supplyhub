import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import {
  organizations,
  purchaseOrderDivergences,
  purchaseOrderEvents,
  purchaseOrderItems,
  purchaseOrderReceiptItems,
  purchaseOrderReceipts,
  purchaseOrders,
  quotes,
  rfqItems,
  rfqs,
  users,
} from "@/db/schema";
import { recordAuditEvent } from "@/modules/audit";
import { AuthError } from "@/modules/auth-orgs/errors";
import type { TenantIdentity, Transaction } from "@/modules/auth-orgs/session";
import { BASE_UNITS } from "@/modules/catalog/units";
import { recordPurchaseOrderPriceSnapshots } from "@/modules/price-history/recording";
import {
  createDrizzleMagicTokenStore,
  MagicTokenService,
} from "@/modules/notifications";
import { compare } from "@/modules/quotes/comparison";
import { businessDate } from "@/modules/quotes/input";
import { submittedQuotes } from "@/modules/quotes/service";
import { companyName, notFound, workflowActor } from "@/modules/rfq/access";
import {
  appLink,
  enqueueEmail,
  listRfqInviteDeliveries,
} from "@/modules/rfq/notifications";
import type { OrderTransitionStatus } from "./input";
import { orderStatus } from "./labels";
import { buildItemReceiptSummary } from "./receipts";

type Mode = "single" | "split";
type Side = "buyer" | "supplier";
const snapshotUnits = z.array(
  z.object({ orderItemId: z.uuid(), unit: z.enum(BASE_UNITS) }),
);

async function buyerComparison(
  tx: Transaction,
  identity: TenantIdentity,
  id: string,
  lock: boolean,
) {
  const buyer = await workflowActor(tx, identity, "buyer", lock);
  const query = tx
    .select()
    .from(rfqs)
    .where(and(eq(rfqs.id, id), eq(rfqs.buyerOrganizationId, buyer.id)));
  const [rfq] = lock ? await query.for("update") : await query;
  if (!rfq) notFound();
  const items = await tx
    .select()
    .from(rfqItems)
    .where(eq(rfqItems.rfqId, rfq.id))
    .orderBy(asc(rfqItems.position));
  const offers = await submittedQuotes(tx, rfq.id);
  const today = businessDate();
  const plans = compare(
    items,
    offers.filter(
      (o) => o.status === "SUBMITTED" && o.validUntil && o.validUntil >= today,
    ),
  );
  return { buyer, rfq, items, offers, plans };
}

export async function readComparison(identity: TenantIdentity, id: string) {
  return getDb().transaction(async (tx) => {
    const { rfq, items, offers, plans } = await buyerComparison(
      tx,
      identity,
      id,
      false,
    );
    const deliveries = await listRfqInviteDeliveries(tx, rfq.id);
    return {
      rfq,
      items,
      plans,
      deliveries,
      offers: offers.map(({ supplierEmail: _email, ...offer }) => {
        void _email;
        return offer;
      }),
    };
  });
}

export async function checkout(
  identity: TenantIdentity,
  id: string,
  mode: Mode,
  expected: Record<string, string>,
  correlationId?: string,
) {
  return getDb().transaction(async (tx) => {
    const { buyer, rfq, items, offers, plans } = await buyerComparison(
      tx,
      identity,
      id,
      true,
    );
    if (rfq.status !== "OPEN")
      throw new AuthError(
        409,
        "Esta cotação já foi finalizada ou não está aberta.",
      );
    const plan = plans[mode];
    if (!plan || (mode === "split" && !plans.splitExact))
      throw new AuthError(
        409,
        "Não foi possível confirmar uma combinação válida para todos os itens.",
      );
    if (
      Object.keys(expected).length !== items.length ||
      plan.awards.some((award) =>
        award.lines.some((line) => expected[line.rfqItemId] !== award.quoteId),
      )
    )
      throw new AuthError(
        409,
        "As propostas mudaram. Atualize o comparador antes de fechar.",
      );

    const now = new Date();
    const orders = [];
    for (const award of plan.awards) {
      const offer = offers.find((row) => row.id === award.quoteId)!;
      const awardedLines = award.lines.map((line) => ({
        ...line,
        orderItemId: randomUUID(),
      }));
      const [order] = await tx
        .insert(purchaseOrders)
        .values({
          rfqId: rfq.id,
          quoteId: offer.id,
          buyerOrganizationId: buyer.id,
          supplierOrganizationId: offer.supplierOrganizationId,
          termsSnapshot: {
            buyerName: companyName(buyer),
            supplierName: offer.supplierName,
            title: rfq.title,
            deliveryCep: rfq.deliveryCep,
            deliveryState: rfq.deliveryState,
            deliveryCity: rfq.deliveryCity,
            deliveryDays: offer.deliveryDays,
            validUntil: offer.validUntil,
            freightType: offer.freightType,
            freightUnknown: award.freightUnknown,
            quotedFreightCents: offer.freightCents,
            freeFreightAboveCents: offer.freeFreightAboveCents,
            minOrderCents: offer.minOrderCents,
            paymentTerms: offer.terms.map(
              ({
                method,
                dueDays,
                installments,
                discountBps,
                requiresCreditAnalysis,
                notes,
              }) => ({
                method,
                dueDays,
                installments,
                discountBps,
                requiresCreditAnalysis,
                notes,
              }),
            ),
            notes: offer.notes,
            demand: awardedLines.map((line) => {
              const item = items.find((row) => row.id === line.rfqItemId)!;
              return {
                orderItemId: line.orderItemId,
                productId: item.productId,
                description: item.description,
                quantity: Number(item.quantity),
                unit: item.unit,
              };
            }),
          },
          subtotalCents: award.subtotalCents,
          freightCents: award.freightCents,
          totalCents: award.subtotalCents + award.freightCents,
        })
        .returning({ id: purchaseOrders.id });
      await tx.insert(purchaseOrderItems).values(
        awardedLines.map((line) => {
          const item = items.find((row) => row.id === line.rfqItemId)!;
          const quoteLine = offer.lines.find(
            (row) => row.id === line.quoteItemId,
          )!;
          return {
            id: line.orderItemId,
            purchaseOrderId: order.id,
            rfqItemId: item.id,
            quoteItemId: quoteLine.id,
            descriptionSnapshot:
              quoteLine.availability === "EQUIVALENT"
                ? `${item.description} → ${quoteLine.equivalentDescription} (${quoteLine.equivalentBrand})`
                : item.description,
            quantity: String(line.packs),
            packUnit: quoteLine.packUnit,
            packQuantity: quoteLine.packQuantity,
            unitPriceCents: line.packPriceCents,
            totalCents: line.totalCents,
          };
        }),
      );
      await tx.insert(purchaseOrderEvents).values({
        purchaseOrderId: order.id,
        actorOrganizationId: buyer.id,
        actorUserId: identity.userId,
        fromStatus: null,
        toStatus: "PENDING_CONFIRMATION",
        idempotencyKey: "order-created",
        metadata: { rfqId: rfq.id, quoteId: offer.id, mode },
      });
      await recordPurchaseOrderPriceSnapshots(tx, {
        purchaseOrderId: order.id,
        quoteId: offer.id,
        buyerOrganizationId: buyer.id,
        supplierOrganizationId: offer.supplierOrganizationId,
        freightType: offer.freightType,
        freightCents: award.freightUnknown ? null : award.freightCents,
        freightUnknown: award.freightUnknown,
        observedAt: now,
        lines: awardedLines.flatMap((line) => {
          const item = items.find((row) => row.id === line.rfqItemId)!;
          const quoteLine = offer.lines.find(
            (row) => row.id === line.quoteItemId,
          )!;
          if (quoteLine.availability !== "AVAILABLE") return [];
          return [
            {
              purchaseOrderItemId: line.orderItemId,
              quoteItemId: quoteLine.id,
              productId: item.productId,
              baseUnit: item.unit,
              packUnit: quoteLine.packUnit,
              packQuantity: Number(quoteLine.packQuantity),
              quantity: line.packs,
              unitPriceCents: line.packPriceCents,
            },
          ];
        }),
      });
      await recordAuditEvent(tx, {
        organizationId: buyer.id,
        actorUserId: identity.userId,
        action: "order.created",
        entityType: "purchase_order",
        entityId: order.id,
        outcome: "SUCCESS",
        source: "API",
        correlationId,
        metadata: {
          rfqId: rfq.id,
          quoteId: offer.id,
          mode,
          totalCents: award.subtotalCents + award.freightCents,
        },
      });
      orders.push(order);
    }
    await tx
      .update(quotes)
      .set({ status: "REJECTED", updatedAt: now })
      .where(and(eq(quotes.rfqId, id), eq(quotes.status, "SUBMITTED")));
    await tx
      .update(quotes)
      .set({ status: "ACCEPTED", updatedAt: now })
      .where(
        inArray(
          quotes.id,
          plan.awards.map((award) => award.quoteId),
        ),
      );
    await tx
      .update(rfqs)
      .set({ status: "CLOSED", closedAt: now, updatedAt: now })
      .where(eq(rfqs.id, id));
    await new MagicTokenService(
      createDrizzleMagicTokenStore(tx, correlationId),
    ).revokeRfqTokens(id, identity.userId);
    return orders;
  });
}

export async function readOrders(
  identity: TenantIdentity,
  side: Side,
  id?: string,
) {
  return getDb().transaction(async (tx) => {
    const actor = await workflowActor(tx, identity, side);
    const orders = await tx
      .select()
      .from(purchaseOrders)
      .where(
        and(
          eq(
            side === "buyer"
              ? purchaseOrders.buyerOrganizationId
              : purchaseOrders.supplierOrganizationId,
            actor.id,
          ),
          id ? eq(purchaseOrders.id, id) : undefined,
        ),
      )
      .orderBy(desc(purchaseOrders.createdAt));
    if (id && !orders.length) notFound();
    if (!orders.length) return [];
    const lines = await tx
      .select()
      .from(purchaseOrderItems)
      .where(
        inArray(
          purchaseOrderItems.purchaseOrderId,
          orders.map((order) => order.id),
        ),
      )
      .orderBy(asc(purchaseOrderItems.descriptionSnapshot));
    return orders.map(({ rfqId, quoteId, ...order }) => {
      const units =
        snapshotUnits.safeParse(order.termsSnapshot.demand).data ?? [];
      const unitById = new Map(
        units.map(({ orderItemId, unit }) => [orderItemId, unit]),
      );
      return {
        ...order,
        ...(side === "buyer" ? { rfqId, quoteId } : {}),
        items: lines
          .filter((item) => item.purchaseOrderId === order.id)
          .map(
            ({
              id,
              descriptionSnapshot,
              quantity,
              packUnit,
              packQuantity,
              unitPriceCents,
              totalCents,
            }) => ({
              id,
              descriptionSnapshot,
              quantity,
              packUnit,
              packQuantity,
              baseUnit: unitById.get(id) ?? null,
              unitPriceCents,
              totalCents,
            }),
          ),
      };
    });
  });
}

type OrderStatus = keyof typeof orderStatus;

const allowedTransitions: Record<
  Side,
  Partial<Record<OrderStatus, readonly OrderTransitionStatus[]>>
> = {
  supplier: {
    PENDING_CONFIRMATION: ["CONFIRMED", "CANCELLED"],
    CONFIRMED: ["INVOICED", "CANCELLED"],
    INVOICED: ["SHIPPED"],
    SHIPPED: ["DELIVERED"],
  },
  buyer: {
    PENDING_CONFIRMATION: ["CANCELLED"],
    CONFIRMED: ["CANCELLED"],
    SHIPPED: ["DELIVERED"],
    PARTIALLY_RECEIVED: ["DELIVERED"],
  },
};

export type UpdateOrderStatusOptions = {
  side?: Side;
  reason?: string;
  idempotencyKey?: string;
};

export async function updateOrderStatus(
  identity: TenantIdentity,
  id: string,
  status: OrderTransitionStatus,
  correlationId?: string,
  options?: UpdateOrderStatusOptions,
) {
  const side: Side = options?.side ?? "supplier";
  return getDb().transaction(async (tx) => {
    const actor = await workflowActor(tx, identity, side, true);
    const [order] = await tx
      .select()
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.id, id),
          eq(
            side === "buyer"
              ? purchaseOrders.buyerOrganizationId
              : purchaseOrders.supplierOrganizationId,
            actor.id,
          ),
        ),
      )
      .for("update");
    if (!order) notFound();

    if (options?.idempotencyKey) {
      const [existingEvent] = await tx
        .select()
        .from(purchaseOrderEvents)
        .where(
          and(
            eq(purchaseOrderEvents.purchaseOrderId, order.id),
            eq(purchaseOrderEvents.idempotencyKey, options.idempotencyKey),
          ),
        );
      if (existingEvent) {
        if (existingEvent.toStatus === status) {
          return {
            id: order.id,
            status: existingEvent.toStatus,
            eventId: existingEvent.id,
            replayed: true,
          };
        }
        throw new AuthError(
          409,
          "Chave de idempotência já utilizada para outra transição.",
        );
      }
    }

    const allowed = allowedTransitions[side][order.status] ?? [];
    if (!allowed.includes(status)) {
      throw new AuthError(409, "Esta transição de status não é permitida.");
    }

    const reason = options?.reason?.trim();
    if (status === "CANCELLED" && (!reason || reason.length < 3)) {
      throw new AuthError(422, "Informe o motivo do cancelamento.");
    }

    if (
      side === "buyer" &&
      (order.status === "PARTIALLY_RECEIVED" || order.status === "SHIPPED") &&
      status === "DELIVERED"
    ) {
      const [orderItems, receipts, openDivergences] = await Promise.all([
        tx
          .select({
            id: purchaseOrderItems.id,
            descriptionSnapshot: purchaseOrderItems.descriptionSnapshot,
            quantity: purchaseOrderItems.quantity,
            packUnit: purchaseOrderItems.packUnit,
          })
          .from(purchaseOrderItems)
          .where(eq(purchaseOrderItems.purchaseOrderId, order.id)),
        tx
          .select({
            id: purchaseOrderReceipts.id,
            correctsReceiptId: purchaseOrderReceipts.correctsReceiptId,
          })
          .from(purchaseOrderReceipts)
          .where(eq(purchaseOrderReceipts.purchaseOrderId, order.id)),
        tx
          .select({ id: purchaseOrderDivergences.id })
          .from(purchaseOrderDivergences)
          .where(
            and(
              eq(purchaseOrderDivergences.purchaseOrderId, order.id),
              eq(purchaseOrderDivergences.status, "OPEN"),
            ),
          ),
      ]);
      const receiptItems = receipts.length
        ? await tx
            .select({
              receiptId: purchaseOrderReceiptItems.receiptId,
              purchaseOrderItemId:
                purchaseOrderReceiptItems.purchaseOrderItemId,
              acceptedQuantity: purchaseOrderReceiptItems.acceptedQuantity,
              rejectedQuantity: purchaseOrderReceiptItems.rejectedQuantity,
            })
            .from(purchaseOrderReceiptItems)
            .where(
              inArray(
                purchaseOrderReceiptItems.receiptId,
                receipts.map((receipt) => receipt.id),
              ),
            )
        : [];
      const summary = buildItemReceiptSummary(
        orderItems,
        receipts,
        receiptItems,
      );
      const hasRemaining =
        order.status === "PARTIALLY_RECEIVED" &&
        summary.some(
          (row) => Math.round(Number(row.remainingQuantity) * 1000) > 0,
        );
      if (
        (hasRemaining || openDivergences.length > 0) &&
        (!reason || reason.length < 3)
      ) {
        throw new AuthError(
          422,
          "Informe uma justificativa para concluir o pedido com pendências ou divergências abertas.",
        );
      }
    }

    const now = new Date();
    await tx
      .update(purchaseOrders)
      .set({ status, updatedAt: now })
      .where(eq(purchaseOrders.id, order.id));

    const [event] = await tx
      .insert(purchaseOrderEvents)
      .values({
        purchaseOrderId: order.id,
        actorOrganizationId: actor.id,
        actorUserId: identity.userId,
        fromStatus: order.status,
        toStatus: status,
        reason: reason ?? null,
        idempotencyKey: options?.idempotencyKey ?? null,
        metadata: { side },
      })
      .returning({ id: purchaseOrderEvents.id });

    await recordAuditEvent(tx, {
      organizationId: actor.id,
      actorUserId: identity.userId,
      action:
        status === "CANCELLED" ? "order.cancelled" : "order.status_changed",
      entityType: "purchase_order",
      entityId: order.id,
      outcome: "SUCCESS",
      source: "API",
      correlationId,
      metadata: {
        from: order.status,
        to: status,
        side,
        reason: reason ?? null,
        eventId: event.id,
      },
    });

    const counterpartyId =
      side === "supplier"
        ? order.buyerOrganizationId
        : order.supplierOrganizationId;
    const [counterparty] = await tx
      .select()
      .from(organizations)
      .where(eq(organizations.id, counterpartyId));
    if (counterparty) {
      const linkPath =
        side === "supplier"
          ? `/pedidos/${order.id}`
          : `/fornecedores/pedidos/${order.id}`;
      if (status === "CONFIRMED") {
        await enqueueEmail(tx, counterparty.email, {
          type: "ORDER_CONFIRMED",
          channel: "EMAIL",
          aggregateType: "purchase_order",
          aggregateId: id,
          idempotencyKey: `order-confirmed:${id}`,
          correlationId,
          payload: {
            recipientName: companyName(counterparty),
            orderReference: id.slice(0, 8).toUpperCase(),
            link: appLink(`/pedidos#${id}`),
          },
        });
      } else {
        await enqueueEmail(tx, counterparty.email, {
          type: "ORDER_STATUS_UPDATED",
          channel: "EMAIL",
          aggregateType: "purchase_order",
          aggregateId: id,
          idempotencyKey: `order-status:${id}:${event.id}`,
          correlationId,
          payload: {
            recipientName: companyName(counterparty),
            orderReference: id.slice(0, 8).toUpperCase(),
            statusLabel: orderStatus[status],
            ...(reason ? { reason } : {}),
            link: appLink(linkPath),
          },
        });
      }
    }

    return { id, status, eventId: event.id, replayed: false };
  });
}

export async function listOrderEvents(
  identity: TenantIdentity,
  side: Side,
  id: string,
) {
  return getDb().transaction(async (tx) => {
    const actor = await workflowActor(tx, identity, side, false);
    const [order] = await tx
      .select({ id: purchaseOrders.id })
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.id, id),
          eq(
            side === "buyer"
              ? purchaseOrders.buyerOrganizationId
              : purchaseOrders.supplierOrganizationId,
            actor.id,
          ),
        ),
      );
    if (!order) notFound();

    const rows = await tx
      .select({
        id: purchaseOrderEvents.id,
        purchaseOrderId: purchaseOrderEvents.purchaseOrderId,
        actorOrganizationId: purchaseOrderEvents.actorOrganizationId,
        actorOrganizationName: organizations.tradeName,
        actorOrganizationLegalName: organizations.legalName,
        actorUserId: purchaseOrderEvents.actorUserId,
        actorUserName: users.name,
        fromStatus: purchaseOrderEvents.fromStatus,
        toStatus: purchaseOrderEvents.toStatus,
        reason: purchaseOrderEvents.reason,
        metadata: purchaseOrderEvents.metadata,
        createdAt: purchaseOrderEvents.createdAt,
      })
      .from(purchaseOrderEvents)
      .innerJoin(
        organizations,
        eq(organizations.id, purchaseOrderEvents.actorOrganizationId),
      )
      .innerJoin(users, eq(users.id, purchaseOrderEvents.actorUserId))
      .where(eq(purchaseOrderEvents.purchaseOrderId, order.id))
      .orderBy(asc(purchaseOrderEvents.createdAt), asc(purchaseOrderEvents.id));

    return rows.map(
      ({ actorOrganizationName, actorOrganizationLegalName, ...row }) => ({
        ...row,
        actorOrganizationName:
          actorOrganizationName || actorOrganizationLegalName,
      }),
    );
  });
}

export async function requote(identity: TenantIdentity, id: string) {
  return getDb().transaction(async (tx) => {
    const buyer = await workflowActor(tx, identity, "buyer", true);
    const [order] = await tx
      .select()
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.id, id),
          eq(purchaseOrders.buyerOrganizationId, buyer.id),
        ),
      );
    if (!order) notFound();
    const [previous] = await tx
      .select()
      .from(rfqs)
      .where(eq(rfqs.id, order.rfqId));
    const [draft] = await tx
      .insert(rfqs)
      .values({
        buyerOrganizationId: buyer.id,
        createdByUserId: identity.userId,
        title: `Recotação · ${previous.title ?? "Pedido"}`.slice(0, 120),
        deliveryCep: previous.deliveryCep,
        deliveryState: previous.deliveryState,
        deliveryCity: previous.deliveryCity,
        notes: previous.notes,
      })
      .returning({ id: rfqs.id });
    const lines = await tx
      .select({ item: rfqItems })
      .from(purchaseOrderItems)
      .innerJoin(rfqItems, eq(rfqItems.id, purchaseOrderItems.rfqItemId))
      .where(eq(purchaseOrderItems.purchaseOrderId, id))
      .orderBy(asc(rfqItems.position));
    await tx.insert(rfqItems).values(
      lines.map(({ item }) => ({
        rfqId: draft.id,
        productId: item.productId,
        description: item.description,
        quantity: item.quantity,
        unit: item.unit,
        notes: item.notes,
        position: item.position,
      })),
    );
    return draft;
  });
}
