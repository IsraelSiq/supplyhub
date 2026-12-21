import type { Database } from "@/db";
import { productPriceSnapshots } from "@/db/schema";
import type { Transaction } from "@/modules/auth-orgs/session";
import {
  normalizeUnitPriceCents,
  type BaseUnit,
} from "@/modules/catalog/units";
import {
  computeFiscalRetainUntil,
  computePriceHistoryRetainUntil,
} from "@/modules/lgpd/policy";
import { DEFAULT_PUBLIC_OFFER_VALIDITY_DAYS } from "./types";

const DAY_MS = 86_400_000;

function parseQuoteValidUntil(
  validUntil: string | null | undefined,
): Date | null {
  if (!validUntil) return null;
  // Quote validUntil is a YYYY-MM-DD business date in America/Sao_Paulo (-03:00).
  const parsed = new Date(`${validUntil}T23:59:59.999-03:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function buildUnavailableComponents(params: {
  freightType: "CIF" | "FIXED" | "FOB" | null;
  freightCents: number | null;
  taxesIncluded: boolean | null;
}): string[] {
  const missing: string[] = [];
  if (params.taxesIncluded === null) {
    missing.push("taxes");
  }
  if (
    params.freightType === null ||
    params.freightType === "FOB" ||
    (params.freightType === "FIXED" && params.freightCents === null)
  ) {
    missing.push("freight");
  }
  return missing;
}

export type PublicOfferSnapshotInput = {
  offerId: string;
  productId: string;
  supplierOrganizationId: string;
  baseUnit: BaseUnit;
  packUnit: string;
  packQuantity: number;
  minOrderQuantity: number;
  referencePriceCents: number | null;
  tiers: ReadonlyArray<{
    minQuantity: number;
    maxQuantity?: number | null;
    unitPriceCents: number;
  }>;
  observedAt?: Date;
  validityDays?: number;
};

export async function recordPublicOfferPriceSnapshots(
  db: Database | Transaction,
  input: PublicOfferSnapshotInput,
): Promise<void> {
  if (input.packQuantity <= 0) return;

  const observedAt = input.observedAt ?? new Date();
  const validityDays = input.validityDays ?? DEFAULT_PUBLIC_OFFER_VALIDITY_DAYS;
  const validUntil = new Date(observedAt.getTime() + validityDays * DAY_MS);
  const retainUntil = computePriceHistoryRetainUntil(observedAt);
  const unavailableComponents = buildUnavailableComponents({
    freightType: null,
    freightCents: null,
    taxesIncluded: null,
  });

  const minOrderQuantity = Math.max(input.minOrderQuantity, 1);
  const points: Array<{ quantity: number; unitPriceCents: number }> = [];
  if (input.referencePriceCents !== null) {
    points.push({
      quantity: minOrderQuantity,
      unitPriceCents: input.referencePriceCents,
    });
  }
  for (const tier of input.tiers) {
    if (tier.maxQuantity != null && tier.maxQuantity < minOrderQuantity) {
      continue;
    }
    const effectiveQuantity = Math.max(tier.minQuantity, minOrderQuantity);
    if (
      !points.some(
        (point) =>
          point.quantity === effectiveQuantity &&
          point.unitPriceCents === tier.unitPriceCents,
      )
    ) {
      points.push({
        quantity: effectiveQuantity,
        unitPriceCents: tier.unitPriceCents,
      });
    }
  }

  if (points.length === 0) return;

  await db.insert(productPriceSnapshots).values(
    points.map((point) => ({
      productId: input.productId,
      ownerOrganizationId: null,
      supplierOrganizationId: input.supplierOrganizationId,
      source: "PUBLIC_OFFER" as const,
      visibility: "PUBLIC" as const,
      offerId: input.offerId,
      currency: "BRL",
      unitPriceCents: point.unitPriceCents,
      normalizedUnitPriceCents: String(
        normalizeUnitPriceCents(point.unitPriceCents, input.packQuantity),
      ),
      baseUnit: input.baseUnit,
      packUnit: input.packUnit.toUpperCase(),
      packQuantity: String(input.packQuantity),
      quantity: String(point.quantity),
      freightType: null,
      freightCents: null,
      taxesIncluded: null,
      unavailableComponents,
      observedAt,
      validUntil,
      retainUntil,
    })),
  );
}

export type QuotePriceSnapshotLineInput = {
  quoteItemId: string;
  productId: string | null;
  baseUnit: BaseUnit;
  packUnit: string;
  packQuantity: number;
  quantity: number;
  unitPriceCents: number;
};

export async function recordQuotePriceSnapshots(
  db: Database | Transaction,
  input: {
    quoteId: string;
    buyerOrganizationId: string;
    supplierOrganizationId: string;
    freightType: "CIF" | "FIXED" | "FOB";
    freightCents: number | null;
    validUntil: string | null;
    observedAt?: Date;
    lines: readonly QuotePriceSnapshotLineInput[];
  },
): Promise<void> {
  const catalogLines = input.lines.filter(
    (line): line is QuotePriceSnapshotLineInput & { productId: string } =>
      line.productId !== null && line.packQuantity > 0 && line.quantity > 0,
  );
  if (catalogLines.length === 0) return;

  const observedAt = input.observedAt ?? new Date();
  const validUntil = parseQuoteValidUntil(input.validUntil);
  const retainUntil = computePriceHistoryRetainUntil(observedAt);
  const unavailableComponents = buildUnavailableComponents({
    freightType: input.freightType,
    freightCents: input.freightCents,
    taxesIncluded: null,
  });

  const ownerOrgIds = Array.from(
    new Set([input.buyerOrganizationId, input.supplierOrganizationId]),
  );

  const values = ownerOrgIds.flatMap((ownerOrganizationId) =>
    catalogLines.map((line) => ({
      productId: line.productId,
      ownerOrganizationId,
      supplierOrganizationId: input.supplierOrganizationId,
      source: "OWN_QUOTE" as const,
      visibility: "TENANT_PRIVATE" as const,
      quoteId: input.quoteId,
      quoteItemId: line.quoteItemId,
      currency: "BRL",
      unitPriceCents: line.unitPriceCents,
      normalizedUnitPriceCents: String(
        normalizeUnitPriceCents(line.unitPriceCents, line.packQuantity),
      ),
      baseUnit: line.baseUnit,
      packUnit: line.packUnit.toUpperCase(),
      packQuantity: String(line.packQuantity),
      quantity: String(line.quantity),
      freightType: input.freightType,
      freightCents: input.freightCents,
      taxesIncluded: null,
      unavailableComponents,
      observedAt,
      validUntil,
      retainUntil,
    })),
  );

  await db.insert(productPriceSnapshots).values(values);
}

export type PurchaseOrderPriceSnapshotLineInput = {
  purchaseOrderItemId: string;
  quoteItemId: string | null;
  productId: string | null;
  baseUnit: BaseUnit;
  packUnit: string;
  packQuantity: number;
  quantity: number;
  unitPriceCents: number;
};

export async function recordPurchaseOrderPriceSnapshots(
  db: Database | Transaction,
  input: {
    purchaseOrderId: string;
    quoteId: string;
    buyerOrganizationId: string;
    supplierOrganizationId: string;
    freightType: "CIF" | "FIXED" | "FOB";
    freightCents: number | null;
    freightUnknown: boolean;
    observedAt?: Date;
    lines: readonly PurchaseOrderPriceSnapshotLineInput[];
  },
): Promise<void> {
  const catalogLines = input.lines.filter(
    (
      line,
    ): line is PurchaseOrderPriceSnapshotLineInput & { productId: string } =>
      line.productId !== null && line.packQuantity > 0 && line.quantity > 0,
  );
  if (catalogLines.length === 0) return;

  const observedAt = input.observedAt ?? new Date();
  const retainUntil = computeFiscalRetainUntil(observedAt);
  const effectiveFreightCents = input.freightUnknown
    ? null
    : input.freightCents;
  const unavailableComponents = buildUnavailableComponents({
    freightType: input.freightUnknown ? "FOB" : input.freightType,
    freightCents: effectiveFreightCents,
    taxesIncluded: null,
  });

  const ownerOrgIds = Array.from(
    new Set([input.buyerOrganizationId, input.supplierOrganizationId]),
  );

  const values = ownerOrgIds.flatMap((ownerOrganizationId) =>
    catalogLines.map((line) => ({
      productId: line.productId,
      ownerOrganizationId,
      supplierOrganizationId: input.supplierOrganizationId,
      source: "PURCHASED_ORDER" as const,
      visibility: "TENANT_PRIVATE" as const,
      quoteId: input.quoteId,
      quoteItemId: line.quoteItemId,
      purchaseOrderId: input.purchaseOrderId,
      purchaseOrderItemId: line.purchaseOrderItemId,
      currency: "BRL",
      unitPriceCents: line.unitPriceCents,
      normalizedUnitPriceCents: String(
        normalizeUnitPriceCents(line.unitPriceCents, line.packQuantity),
      ),
      baseUnit: line.baseUnit,
      packUnit: line.packUnit.toUpperCase(),
      packQuantity: String(line.packQuantity),
      quantity: String(line.quantity),
      freightType: input.freightType,
      freightCents: effectiveFreightCents,
      taxesIncluded: null,
      unavailableComponents,
      observedAt,
      validUntil: null,
      retainUntil,
    })),
  );

  await db.insert(productPriceSnapshots).values(values);
}
