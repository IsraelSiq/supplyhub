import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import {
  organizations,
  purchaseOrderItems,
  purchaseOrders,
  quotes,
  rfqItems,
  rfqs,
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

const nextStatus = {
  PENDING_CONFIRMATION: "CONFIRMED",
  CONFIRMED: "INVOICED",
  INVOICED: "SHIPPED",
  SHIPPED: "DELIVERED",
} as const;

export async function updateOrderStatus(
  identity: TenantIdentity,
  id: string,
  status: (typeof nextStatus)[keyof typeof nextStatus],
  correlationId?: string,
) {
  return getDb().transaction(async (tx) => {
    const supplier = await workflowActor(tx, identity, "supplier", true);
    const [order] = await tx
      .select()
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.id, id),
          eq(purchaseOrders.supplierOrganizationId, supplier.id),
        ),
      )
      .for("update");
    if (!order) notFound();
    if (
      !(order.status in nextStatus) ||
      nextStatus[order.status as keyof typeof nextStatus] !== status
    )
      throw new AuthError(409, "Esta transição de status não é permitida.");
    await tx
      .update(purchaseOrders)
      .set({ status, updatedAt: new Date() })
      .where(eq(purchaseOrders.id, order.id));
    await recordAuditEvent(tx, {
      organizationId: supplier.id,
      actorUserId: identity.userId,
      action: "order.status_changed",
      entityType: "purchase_order",
      entityId: order.id,
      outcome: "SUCCESS",
      source: "API",
      correlationId,
      metadata: { from: order.status, to: status },
    });
    if (status === "CONFIRMED") {
      const [buyer] = await tx
        .select()
        .from(organizations)
        .where(eq(organizations.id, order.buyerOrganizationId));
      await enqueueEmail(tx, buyer.email, {
        type: "ORDER_CONFIRMED",
        channel: "EMAIL",
        aggregateType: "purchase_order",
        aggregateId: id,
        idempotencyKey: `order-confirmed:${id}`,
        correlationId,
        payload: {
          recipientName: companyName(buyer),
          orderReference: id.slice(0, 8).toUpperCase(),
          link: appLink(`/pedidos#${id}`),
        },
      });
    }
    return { id, status };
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
