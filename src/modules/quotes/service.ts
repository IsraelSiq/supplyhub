import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { getDb } from "@/db";
import {
  organizations,
  quoteItemDiscountTiers,
  quoteItems,
  quotePaymentTerms,
  quotes,
  rfqInvites,
  rfqItems,
  rfqs,
} from "@/db/schema";
import { recordAuditEvent } from "@/modules/audit";
import { AuthError } from "@/modules/auth-orgs/errors";
import type { TenantIdentity, Transaction } from "@/modules/auth-orgs/session";
import { normalizeUnitPriceCents } from "@/modules/catalog/units";
import { recordQuotePriceSnapshots } from "@/modules/price-history/recording";
import {
  createDrizzleMagicTokenStore,
  MagicTokenService,
} from "@/modules/notifications";
import { companyName, notFound, workflowActor } from "@/modules/rfq/access";
import { appLink, enqueueEmail } from "@/modules/rfq/notifications";
import { priceLine } from "./comparison";
import { businessDate, type QuoteInput } from "./input";

type Access =
  | { identity: TenantIdentity; inviteId: string }
  | { token: string; ip?: string };

async function authorize(access: Access, correlationId?: string) {
  if ("identity" in access)
    return { ...access, supplierId: access.identity.organizationId };
  const result = await new MagicTokenService(
    createDrizzleMagicTokenStore(getDb(), correlationId),
  ).verifyToken(access.token, access.ip);
  if (!result.ok)
    throw new AuthError(
      result.reason === "rate_limited" ? 429 : 410,
      "O link está indisponível ou expirou. Solicite um novo contato ao comprador.",
    );
  return {
    inviteId: result.invite.id,
    supplierId: result.invite.supplierOrganizationId,
  };
}

async function inviteScope(
  tx: Transaction,
  access: Awaited<ReturnType<typeof authorize>>,
  lock: boolean,
) {
  if ("identity" in access)
    await workflowActor(tx, access.identity, "supplier", lock);
  const scope = and(
    eq(rfqInvites.id, access.inviteId),
    eq(rfqInvites.supplierOrganizationId, access.supplierId),
  );
  const [ref] = await tx
    .select({ rfqId: rfqInvites.rfqId })
    .from(rfqInvites)
    .where(scope);
  if (!ref) notFound();
  const query = tx.select().from(rfqs).where(eq(rfqs.id, ref.rfqId));
  const [rfq] = lock ? await query.for("update") : await query;
  const inviteQuery = tx
    .select({
      id: rfqInvites.id,
      status: rfqInvites.status,
      revokedAt: rfqInvites.revokedAt,
      tokenExpiresAt: rfqInvites.tokenExpiresAt,
      supplier: organizations,
    })
    .from(rfqInvites)
    .innerJoin(
      organizations,
      eq(organizations.id, rfqInvites.supplierOrganizationId),
    )
    .where(
      and(
        scope,
        eq(organizations.isSupplier, true),
        ne(organizations.status, "SUSPENDED"),
      ),
    );
  const [invite] = lock
    ? await inviteQuery.for("update", { of: rfqInvites })
    : await inviteQuery;
  if (!invite || !rfq) notFound();
  const now = new Date();
  const canReply =
    rfq.status === "OPEN" &&
    (!rfq.deadlineAt || rfq.deadlineAt > now) &&
    !invite.revokedAt &&
    (invite.status === "PENDING" || invite.status === "VIEWED");
  if (
    (!canReply && (lock || !("identity" in access))) ||
    (!("identity" in access) &&
      (!invite.tokenExpiresAt || invite.tokenExpiresAt <= now))
  )
    throw new AuthError(
      410,
      "Esta cotação não está mais aberta para resposta.",
    );
  const [buyer] = await tx
    .select()
    .from(organizations)
    .where(eq(organizations.id, rfq.buyerOrganizationId));
  const items = await tx
    .select()
    .from(rfqItems)
    .where(eq(rfqItems.rfqId, rfq.id))
    .orderBy(asc(rfqItems.position));
  return { invite, rfq, buyer, items, canReply };
}

export async function readInvitation(access: Access) {
  const authorized = await authorize(access);
  return getDb().transaction(async (tx) => {
    const { invite, rfq, buyer, items, canReply } = await inviteScope(
      tx,
      authorized,
      false,
    );
    return {
      id: invite.id,
      rfqId: rfq.id,
      canReply,
      status: invite.status,
      buyerName: companyName(buyer),
      title: rfq.title,
      notes: rfq.notes,
      deliveryCep: rfq.deliveryCep,
      deadlineAt: rfq.deadlineAt,
      items: items.map(({ id, description, quantity, unit }) => ({
        id,
        description,
        quantity,
        unit,
      })),
    };
  });
}

export async function submitQuote(
  access: Access,
  input: QuoteInput,
  correlationId?: string,
) {
  const authorized = await authorize(access, correlationId);
  return getDb().transaction(async (tx) => {
    const { invite, rfq, buyer, items } = await inviteScope(
      tx,
      authorized,
      true,
    );
    const now = new Date();
    if (input.validUntil < businessDate(now))
      throw new AuthError(
        400,
        "Informe uma data de validade futura ou de hoje.",
      );
    const expected = new Set(items.map((item) => item.id));
    if (
      input.items.length !== expected.size ||
      input.items.some((item) => !expected.delete(item.rfqItemId))
    )
      throw new AuthError(
        400,
        "Responda uma vez para cada item desta cotação.",
      );
    for (const item of input.items) {
      if (
        item.availability !== "UNAVAILABLE" &&
        !priceLine(
          items.find((row) => row.id === item.rfqItemId)!,
          {
            ...item,
            id: item.rfqItemId,
            packQuantity: String(item.packQuantity),
            unitPriceCents: item.unitPriceCents!,
          },
        )
      )
        throw new AuthError(
          400,
          "O total de um item excede o limite. Verifique o preço e a conversão.",
        );
    }
    const [quote] = await tx
      .insert(quotes)
      .values({
        rfqId: rfq.id,
        inviteId: invite.id,
        supplierOrganizationId: invite.supplier.id,
        status: "SUBMITTED",
        submittedAt: now,
        freightType: input.freightType,
        freightCents:
          input.freightType !== "FOB" ? (input.freightCents ?? 0) : null,
        freeFreightAboveCents: input.freeFreightAboveCents,
        minOrderCents: input.minOrderCents,
        deliveryDays: input.deliveryDays,
        validUntil: input.validUntil,
        notes: input.notes,
      })
      .returning({ id: quotes.id });
    const rows = await tx
      .insert(quoteItems)
      .values(
        input.items.map((item) => {
          const available = item.availability !== "UNAVAILABLE";
          return {
            quoteId: quote.id,
            rfqItemId: item.rfqItemId,
            availability: item.availability,
            equivalentDescription:
              item.availability === "EQUIVALENT"
                ? item.equivalentDescription
                : null,
            equivalentBrand:
              item.availability === "EQUIVALENT" ? item.equivalentBrand : null,
            packUnit: available ? item.packUnit! : "UN",
            packQuantity: available ? String(item.packQuantity!) : "1",
            unitPriceCents: available ? item.unitPriceCents! : null,
            normalizedUnitPriceCents: available
              ? String(
                  normalizeUnitPriceCents(
                    item.unitPriceCents!,
                    item.packQuantity!,
                  ),
                )
              : null,
          };
        }),
      )
      .returning({ id: quoteItems.id, rfqItemId: quoteItems.rfqItemId });
    const itemIds = new Map(rows.map((row) => [row.rfqItemId, row.id]));
    const tiers = input.items.flatMap((item) =>
      item.availability === "UNAVAILABLE"
        ? []
        : item.tiers.map((tier) => ({
            ...tier,
            quoteItemId: itemIds.get(item.rfqItemId)!,
          })),
    );
    if (tiers.length) await tx.insert(quoteItemDiscountTiers).values(tiers);
    await tx
      .insert(quotePaymentTerms)
      .values(
        input.paymentTerms.map((term) => ({ ...term, quoteId: quote.id })),
      );
    const rfqItemById = new Map(items.map((row) => [row.id, row]));
    await recordQuotePriceSnapshots(tx, {
      quoteId: quote.id,
      buyerOrganizationId: rfq.buyerOrganizationId,
      supplierOrganizationId: invite.supplier.id,
      freightType: input.freightType,
      freightCents:
        input.freightType !== "FOB" ? (input.freightCents ?? 0) : null,
      validUntil: input.validUntil,
      observedAt: now,
      lines: input.items
        .filter((item) => item.availability !== "UNAVAILABLE")
        .map((item) => {
          const rfqItem = rfqItemById.get(item.rfqItemId)!;
          const priced = priceLine(rfqItem, {
            ...item,
            id: item.rfqItemId,
            packQuantity: String(item.packQuantity),
            unitPriceCents: item.unitPriceCents!,
          });
          return {
            quoteItemId: itemIds.get(item.rfqItemId)!,
            productId: rfqItem.productId,
            baseUnit: rfqItem.unit,
            packUnit: item.packUnit!,
            packQuantity: item.packQuantity!,
            quantity: priced ? priced.packs : Number(rfqItem.quantity),
            unitPriceCents: priced
              ? priced.packPriceCents
              : item.unitPriceCents!,
          };
        }),
    });
    await tx
      .update(rfqInvites)
      .set({ status: "RESPONDED", updatedAt: now })
      .where(eq(rfqInvites.id, invite.id));
    await recordAuditEvent(tx, {
      organizationId: invite.supplier.id,
      actorUserId: "identity" in access ? access.identity.userId : null,
      action: "quote.submitted",
      entityType: "quote",
      entityId: quote.id,
      outcome: "SUCCESS",
      source: "identity" in access ? "API" : "MAGIC_LINK",
      correlationId,
      ip: "ip" in access ? access.ip : null,
      metadata: {
        rfqId: rfq.id,
        itemCount: input.items.length,
      },
    });
    await enqueueEmail(tx, buyer.email, {
      type: "QUOTE_SUBMITTED",
      channel: "EMAIL",
      aggregateType: "quote",
      aggregateId: quote.id,
      idempotencyKey: `quote-submitted:${quote.id}`,
      correlationId,
      payload: {
        buyerName: companyName(buyer),
        supplierName: companyName(invite.supplier),
        rfqReference: rfq.title || rfq.id,
        link: appLink(`/cotacoes/${rfq.id}`),
      },
    });
    return quote;
  });
}

export async function submittedQuotes(tx: Transaction, rfqId: string) {
  const headers = await tx
    .select({
      quote: quotes,
      supplierName: organizations.legalName,
      tradeName: organizations.tradeName,
      supplierEmail: organizations.email,
    })
    .from(quotes)
    .innerJoin(
      organizations,
      eq(organizations.id, quotes.supplierOrganizationId),
    )
    .where(
      and(
        eq(quotes.rfqId, rfqId),
        inArray(quotes.status, ["SUBMITTED", "ACCEPTED", "REJECTED"]),
      ),
    )
    .orderBy(asc(quotes.submittedAt), asc(quotes.id));
  if (!headers.length) return [];
  const ids = headers.map(({ quote }) => quote.id);
  const lines = await tx
    .select()
    .from(quoteItems)
    .where(inArray(quoteItems.quoteId, ids));
  const terms = await tx
    .select()
    .from(quotePaymentTerms)
    .where(inArray(quotePaymentTerms.quoteId, ids))
    .orderBy(asc(quotePaymentTerms.createdAt), asc(quotePaymentTerms.id));
  const tiers = lines.length
    ? await tx
        .select()
        .from(quoteItemDiscountTiers)
        .where(
          inArray(
            quoteItemDiscountTiers.quoteItemId,
            lines.map((line) => line.id),
          ),
        )
        .orderBy(asc(quoteItemDiscountTiers.minQuantity))
    : [];
  return headers.map(({ quote, supplierName, tradeName, supplierEmail }) => ({
    ...quote,
    supplierName: tradeName || supplierName,
    supplierEmail,
    lines: lines
      .filter((line) => line.quoteId === quote.id)
      .map((line) => ({
        ...line,
        tiers: tiers.filter((tier) => tier.quoteItemId === line.id),
      })),
    terms: terms.filter((term) => term.quoteId === quote.id),
  }));
}
