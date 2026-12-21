import "server-only";

import { and, asc, desc, eq, gt, inArray, or } from "drizzle-orm";
import { getDb, type Database } from "@/db";
import {
  auditLogs,
  lgpdRequests,
  memberships,
  organizationAddresses,
  organizationDocuments,
  organizations,
  productPriceSnapshots,
  purchaseOrderAttachments,
  purchaseOrderItems,
  purchaseOrders,
  quoteItems,
  quotes,
  rfqItems,
  rfqs,
  supplierCoverageAreas,
  supplierOffers,
  users,
} from "@/db/schema";
import { hasPermission } from "@/modules/auth-orgs/rbac";
import type { Viewer } from "@/modules/auth-orgs/viewer";
import { createPrivateStorage } from "@/modules/storage";
import { getLgpdRetentionPolicy } from "./policy";

export const LGPD_EXPORT_SCHEMA_VERSION = 1;
export const LGPD_EXPORT_ENTITY_TYPE = "lgpd_export";

export function canAccessLgpdRequest(
  viewer: Pick<
    Viewer,
    "userId" | "organizationId" | "role" | "isPlatformAdmin"
  >,
  request: {
    organizationId: string;
    requesterUserId: string;
    scope: "USER" | "ORGANIZATION";
  },
): boolean {
  if (request.organizationId !== viewer.organizationId) {
    return false;
  }
  const isManager = hasPermission(viewer.role, "company:write");
  if (request.scope === "ORGANIZATION") {
    return isManager;
  }
  return request.requesterUserId === viewer.userId || isManager;
}

export function createLgpdExportStorage() {
  return createPrivateStorage(
    async (viewer, entity) => {
      if (entity.type !== LGPD_EXPORT_ENTITY_TYPE) return false;
      const [row] = await getDb()
        .select({
          organizationId: lgpdRequests.organizationId,
          requesterUserId: lgpdRequests.requesterUserId,
          scope: lgpdRequests.scope,
        })
        .from(lgpdRequests)
        .where(
          and(
            eq(lgpdRequests.id, entity.id),
            eq(lgpdRequests.organizationId, viewer.organizationId),
          ),
        );
      if (!row) return false;
      return canAccessLgpdRequest(viewer, row);
    },
    async (bytes, mime) => {
      if (mime !== "application/json") return "REJECTED";
      try {
        const parsed = JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(bytes),
        ) as Record<string, unknown>;
        return parsed && parsed.schemaVersion === LGPD_EXPORT_SCHEMA_VERSION
          ? "CLEAN"
          : "REJECTED";
      } catch {
        return "REJECTED";
      }
    },
    { allowedMimes: ["application/json"] },
  );
}

export async function buildUserExportPayload(
  db: Database,
  viewer: Pick<Viewer, "userId" | "organizationId">,
  requestId: string,
  generatedAt: Date = new Date(),
) {
  const [user] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      phone: users.phone,
      anonymizedAt: users.anonymizedAt,
      createdAt: users.createdAt,
      updatedAt: users.updatedAt,
    })
    .from(users)
    .where(eq(users.id, viewer.userId));

  const [membership] = await db
    .select({
      organizationId: memberships.organizationId,
      role: memberships.role,
      createdAt: memberships.createdAt,
    })
    .from(memberships)
    .where(
      and(
        eq(memberships.organizationId, viewer.organizationId),
        eq(memberships.userId, viewer.userId),
      ),
    );

  const userRfqs = await db
    .select({
      id: rfqs.id,
      title: rfqs.title,
      mode: rfqs.mode,
      status: rfqs.status,
      deliveryCep: rfqs.deliveryCep,
      deliveryState: rfqs.deliveryState,
      deliveryCity: rfqs.deliveryCity,
      createdAt: rfqs.createdAt,
    })
    .from(rfqs)
    .where(
      and(
        eq(rfqs.buyerOrganizationId, viewer.organizationId),
        eq(rfqs.createdByUserId, viewer.userId),
      ),
    )
    .orderBy(desc(rfqs.createdAt));

  const userRfqIds = userRfqs.map((r) => r.id);
  const userRfqItems =
    userRfqIds.length > 0
      ? await db
          .select({
            id: rfqItems.id,
            rfqId: rfqItems.rfqId,
            productId: rfqItems.productId,
            description: rfqItems.description,
            quantity: rfqItems.quantity,
            unit: rfqItems.unit,
            notes: rfqItems.notes,
            position: rfqItems.position,
          })
          .from(rfqItems)
          .where(inArray(rfqItems.rfqId, userRfqIds))
          .orderBy(asc(rfqItems.position))
      : [];
  const userRfqItemsByRfq = new Map<string, typeof userRfqItems>();
  for (const item of userRfqItems) {
    const list = userRfqItemsByRfq.get(item.rfqId) ?? [];
    list.push(item);
    userRfqItemsByRfq.set(item.rfqId, list);
  }

  const ownRequests = await db
    .select({
      id: lgpdRequests.id,
      type: lgpdRequests.type,
      scope: lgpdRequests.scope,
      status: lgpdRequests.status,
      dueAt: lgpdRequests.dueAt,
      completedAt: lgpdRequests.completedAt,
      createdAt: lgpdRequests.createdAt,
    })
    .from(lgpdRequests)
    .where(
      and(
        eq(lgpdRequests.organizationId, viewer.organizationId),
        eq(lgpdRequests.requesterUserId, viewer.userId),
      ),
    )
    .orderBy(desc(lgpdRequests.createdAt));

  const ownAuditTrail = await db
    .select({
      id: auditLogs.id,
      action: auditLogs.action,
      entityType: auditLogs.entityType,
      entityId: auditLogs.entityId,
      outcome: auditLogs.outcome,
      source: auditLogs.source,
      correlationId: auditLogs.correlationId,
      retainUntil: auditLogs.retainUntil,
      createdAt: auditLogs.createdAt,
    })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.organizationId, viewer.organizationId),
        eq(auditLogs.actorUserId, viewer.userId),
      ),
    )
    .orderBy(desc(auditLogs.createdAt))
    .limit(500);

  return {
    schemaVersion: LGPD_EXPORT_SCHEMA_VERSION,
    requestId,
    scope: "USER" as const,
    generatedAt: generatedAt.toISOString(),
    retentionPolicy: getLgpdRetentionPolicy(),
    subject: {
      user: user ?? null,
      membership: membership ?? null,
    },
    records: {
      rfqsCreated: userRfqs.map((rfq) => ({
        ...rfq,
        items: userRfqItemsByRfq.get(rfq.id) ?? [],
      })),
      lgpdRequests: ownRequests,
      auditTrail: ownAuditTrail,
    },
  };
}

export async function buildOrganizationExportPayload(
  db: Database,
  viewer: Pick<Viewer, "organizationId">,
  requestId: string,
  generatedAt: Date = new Date(),
) {
  const orgId = viewer.organizationId;

  const [organization] = await db
    .select({
      id: organizations.id,
      legalName: organizations.legalName,
      tradeName: organizations.tradeName,
      cnpj: organizations.cnpj,
      isBuyer: organizations.isBuyer,
      isSupplier: organizations.isSupplier,
      status: organizations.status,
      email: organizations.email,
      phone: organizations.phone,
      whatsapp: organizations.whatsapp,
      cep: organizations.cep,
      state: organizations.state,
      city: organizations.city,
      addressLine: organizations.addressLine,
      anonymizedAt: organizations.anonymizedAt,
      createdAt: organizations.createdAt,
      updatedAt: organizations.updatedAt,
    })
    .from(organizations)
    .where(eq(organizations.id, orgId));

  const [
    addresses,
    coverageAreas,
    documents,
    members,
    offers,
    orgRfqs,
    orgQuotes,
    orgOrders,
    orgPriceSnapshots,
    orgRequests,
    orgAuditTrail,
  ] = await Promise.all([
    db
      .select({
        id: organizationAddresses.id,
        label: organizationAddresses.label,
        cep: organizationAddresses.cep,
        state: organizationAddresses.state,
        city: organizationAddresses.city,
        addressLine: organizationAddresses.addressLine,
        createdAt: organizationAddresses.createdAt,
      })
      .from(organizationAddresses)
      .where(eq(organizationAddresses.organizationId, orgId)),
    db
      .select({
        id: supplierCoverageAreas.id,
        type: supplierCoverageAreas.type,
        state: supplierCoverageAreas.state,
        city: supplierCoverageAreas.city,
        cepStart: supplierCoverageAreas.cepStart,
        cepEnd: supplierCoverageAreas.cepEnd,
      })
      .from(supplierCoverageAreas)
      .where(eq(supplierCoverageAreas.organizationId, orgId)),
    db
      .select({
        id: organizationDocuments.id,
        type: organizationDocuments.type,
        status: organizationDocuments.status,
        validUntil: organizationDocuments.validUntil,
        verifiedAt: organizationDocuments.verifiedAt,
        createdAt: organizationDocuments.createdAt,
      })
      .from(organizationDocuments)
      .where(eq(organizationDocuments.organizationId, orgId)),
    db
      .select({
        userId: users.id,
        name: users.name,
        email: users.email,
        phone: users.phone,
        role: memberships.role,
        anonymizedAt: users.anonymizedAt,
        joinedAt: memberships.createdAt,
      })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.organizationId, orgId)),
    db
      .select({
        id: supplierOffers.id,
        productId: supplierOffers.productId,
        sku: supplierOffers.sku,
        priceMode: supplierOffers.priceMode,
        referencePriceCents: supplierOffers.referencePriceCents,
        packUnit: supplierOffers.packUnit,
        packQuantity: supplierOffers.packQuantity,
        minOrderQuantity: supplierOffers.minOrderQuantity,
        isActive: supplierOffers.isActive,
        createdAt: supplierOffers.createdAt,
      })
      .from(supplierOffers)
      .where(eq(supplierOffers.supplierOrganizationId, orgId)),
    db
      .select({
        id: rfqs.id,
        title: rfqs.title,
        mode: rfqs.mode,
        status: rfqs.status,
        deliveryCep: rfqs.deliveryCep,
        deliveryState: rfqs.deliveryState,
        deliveryCity: rfqs.deliveryCity,
        createdAt: rfqs.createdAt,
      })
      .from(rfqs)
      .where(eq(rfqs.buyerOrganizationId, orgId))
      .orderBy(desc(rfqs.createdAt)),
    db
      .select({
        id: quotes.id,
        rfqId: quotes.rfqId,
        status: quotes.status,
        freightType: quotes.freightType,
        freightCents: quotes.freightCents,
        deliveryDays: quotes.deliveryDays,
        submittedAt: quotes.submittedAt,
        createdAt: quotes.createdAt,
      })
      .from(quotes)
      .where(eq(quotes.supplierOrganizationId, orgId))
      .orderBy(desc(quotes.createdAt)),
    db
      .select({
        id: purchaseOrders.id,
        rfqId: purchaseOrders.rfqId,
        quoteId: purchaseOrders.quoteId,
        buyerOrganizationId: purchaseOrders.buyerOrganizationId,
        supplierOrganizationId: purchaseOrders.supplierOrganizationId,
        status: purchaseOrders.status,
        termsSnapshot: purchaseOrders.termsSnapshot,
        subtotalCents: purchaseOrders.subtotalCents,
        freightCents: purchaseOrders.freightCents,
        totalCents: purchaseOrders.totalCents,
        hasInvoiceFile: purchaseOrders.invoiceFileKey,
        hasBoletoFile: purchaseOrders.boletoFileKey,
        createdAt: purchaseOrders.createdAt,
      })
      .from(purchaseOrders)
      .where(
        or(
          eq(purchaseOrders.buyerOrganizationId, orgId),
          eq(purchaseOrders.supplierOrganizationId, orgId),
        ),
      )
      .orderBy(desc(purchaseOrders.createdAt)),
    db
      .select({
        id: productPriceSnapshots.id,
        productId: productPriceSnapshots.productId,
        source: productPriceSnapshots.source,
        visibility: productPriceSnapshots.visibility,
        currency: productPriceSnapshots.currency,
        unitPriceCents: productPriceSnapshots.unitPriceCents,
        normalizedUnitPriceCents:
          productPriceSnapshots.normalizedUnitPriceCents,
        baseUnit: productPriceSnapshots.baseUnit,
        packUnit: productPriceSnapshots.packUnit,
        packQuantity: productPriceSnapshots.packQuantity,
        quantity: productPriceSnapshots.quantity,
        freightType: productPriceSnapshots.freightType,
        freightCents: productPriceSnapshots.freightCents,
        taxesIncluded: productPriceSnapshots.taxesIncluded,
        unavailableComponents: productPriceSnapshots.unavailableComponents,
        observedAt: productPriceSnapshots.observedAt,
        validUntil: productPriceSnapshots.validUntil,
        retainUntil: productPriceSnapshots.retainUntil,
      })
      .from(productPriceSnapshots)
      .where(
        and(
          gt(productPriceSnapshots.retainUntil, new Date()),
          or(
            eq(productPriceSnapshots.ownerOrganizationId, orgId),
            and(
              eq(productPriceSnapshots.visibility, "PUBLIC"),
              eq(productPriceSnapshots.supplierOrganizationId, orgId),
            ),
          ),
        ),
      )
      .orderBy(desc(productPriceSnapshots.observedAt))
      .limit(500),
    db
      .select({
        id: lgpdRequests.id,
        type: lgpdRequests.type,
        scope: lgpdRequests.scope,
        status: lgpdRequests.status,
        dueAt: lgpdRequests.dueAt,
        completedAt: lgpdRequests.completedAt,
        createdAt: lgpdRequests.createdAt,
      })
      .from(lgpdRequests)
      .where(eq(lgpdRequests.organizationId, orgId))
      .orderBy(desc(lgpdRequests.createdAt)),
    db
      .select({
        id: auditLogs.id,
        action: auditLogs.action,
        entityType: auditLogs.entityType,
        entityId: auditLogs.entityId,
        outcome: auditLogs.outcome,
        source: auditLogs.source,
        correlationId: auditLogs.correlationId,
        retainUntil: auditLogs.retainUntil,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .where(eq(auditLogs.organizationId, orgId))
      .orderBy(desc(auditLogs.createdAt))
      .limit(500),
  ]);

  const rfqIds = orgRfqs.map((r) => r.id);
  const quoteIds = orgQuotes.map((q) => q.id);
  const orderIds = orgOrders.map((o) => o.id);

  const [orgRfqItems, orgQuoteItems, orgOrderItems, orgOrderAttachments] =
    await Promise.all([
      rfqIds.length > 0
        ? db
            .select({
              id: rfqItems.id,
              rfqId: rfqItems.rfqId,
              productId: rfqItems.productId,
              description: rfqItems.description,
              quantity: rfqItems.quantity,
              unit: rfqItems.unit,
              notes: rfqItems.notes,
              position: rfqItems.position,
            })
            .from(rfqItems)
            .where(inArray(rfqItems.rfqId, rfqIds))
            .orderBy(asc(rfqItems.position))
        : Promise.resolve([]),
      quoteIds.length > 0
        ? db
            .select({
              id: quoteItems.id,
              quoteId: quoteItems.quoteId,
              rfqItemId: quoteItems.rfqItemId,
              availability: quoteItems.availability,
              equivalentDescription: quoteItems.equivalentDescription,
              equivalentBrand: quoteItems.equivalentBrand,
              packUnit: quoteItems.packUnit,
              packQuantity: quoteItems.packQuantity,
              unitPriceCents: quoteItems.unitPriceCents,
              normalizedUnitPriceCents: quoteItems.normalizedUnitPriceCents,
              notes: quoteItems.notes,
            })
            .from(quoteItems)
            .where(inArray(quoteItems.quoteId, quoteIds))
        : Promise.resolve([]),
      orderIds.length > 0
        ? db
            .select({
              id: purchaseOrderItems.id,
              purchaseOrderId: purchaseOrderItems.purchaseOrderId,
              rfqItemId: purchaseOrderItems.rfqItemId,
              quoteItemId: purchaseOrderItems.quoteItemId,
              descriptionSnapshot: purchaseOrderItems.descriptionSnapshot,
              quantity: purchaseOrderItems.quantity,
              packUnit: purchaseOrderItems.packUnit,
              packQuantity: purchaseOrderItems.packQuantity,
              unitPriceCents: purchaseOrderItems.unitPriceCents,
              totalCents: purchaseOrderItems.totalCents,
            })
            .from(purchaseOrderItems)
            .where(inArray(purchaseOrderItems.purchaseOrderId, orderIds))
        : Promise.resolve([]),
      orderIds.length > 0
        ? db
            .select({
              purchaseOrderId: purchaseOrderAttachments.purchaseOrderId,
              kind: purchaseOrderAttachments.kind,
            })
            .from(purchaseOrderAttachments)
            .where(
              and(
                inArray(purchaseOrderAttachments.purchaseOrderId, orderIds),
                inArray(purchaseOrderAttachments.kind, ["INVOICE", "BOLETO"]),
              ),
            )
        : Promise.resolve([]),
    ]);

  const rfqItemsByRfq = new Map<string, typeof orgRfqItems>();
  for (const item of orgRfqItems) {
    const list = rfqItemsByRfq.get(item.rfqId) ?? [];
    list.push(item);
    rfqItemsByRfq.set(item.rfqId, list);
  }
  const quoteItemsByQuote = new Map<string, typeof orgQuoteItems>();
  for (const item of orgQuoteItems) {
    const list = quoteItemsByQuote.get(item.quoteId) ?? [];
    list.push(item);
    quoteItemsByQuote.set(item.quoteId, list);
  }
  const orderItemsByOrder = new Map<string, typeof orgOrderItems>();
  for (const item of orgOrderItems) {
    const list = orderItemsByOrder.get(item.purchaseOrderId) ?? [];
    list.push(item);
    orderItemsByOrder.set(item.purchaseOrderId, list);
  }

  const orderAttachmentKindsByOrder = new Map<string, Set<string>>();
  for (const attachment of orgOrderAttachments) {
    const kinds =
      orderAttachmentKindsByOrder.get(attachment.purchaseOrderId) ??
      new Set<string>();
    kinds.add(attachment.kind);
    orderAttachmentKindsByOrder.set(attachment.purchaseOrderId, kinds);
  }

  return {
    schemaVersion: LGPD_EXPORT_SCHEMA_VERSION,
    requestId,
    scope: "ORGANIZATION" as const,
    generatedAt: generatedAt.toISOString(),
    retentionPolicy: getLgpdRetentionPolicy(),
    subject: {
      organization: organization ?? null,
    },
    records: {
      addresses,
      coverageAreas,
      documents,
      members,
      supplierOffers: offers,
      rfqs: orgRfqs.map((rfq) => ({
        ...rfq,
        items: rfqItemsByRfq.get(rfq.id) ?? [],
      })),
      quotes: orgQuotes.map((quote) => ({
        ...quote,
        items: quoteItemsByQuote.get(quote.id) ?? [],
      })),
      purchaseOrders: orgOrders.map(
        ({ hasInvoiceFile, hasBoletoFile, ...order }) => {
          const attachedKinds = orderAttachmentKindsByOrder.get(order.id);
          return {
            ...order,
            hasInvoiceFile:
              Boolean(hasInvoiceFile) || Boolean(attachedKinds?.has("INVOICE")),
            hasBoletoFile:
              Boolean(hasBoletoFile) || Boolean(attachedKinds?.has("BOLETO")),
            items: orderItemsByOrder.get(order.id) ?? [],
          };
        },
      ),
      priceHistorySnapshots: orgPriceSnapshots,
      lgpdRequests: orgRequests,
      auditTrail: orgAuditTrail,
    },
  };
}
