import { and, desc, eq, gt, gte, inArray, isNull, lte, or } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db";
import {
  canonicalProducts,
  organizations,
  productPriceSnapshots,
} from "@/db/schema";
import type { TenantIdentity } from "@/modules/auth-orgs/session";
import { withTenant } from "@/modules/auth-orgs/tenant";
import { CatalogError } from "@/modules/catalog/errors";
import { formatPackLabel } from "@/modules/catalog/units";
import {
  computePriceHistorySummary,
  isSnapshotExpired,
  labelUnavailableComponents,
  PRICE_SNAPSHOT_SOURCE_LABELS,
  PRICE_SNAPSHOT_SOURCES,
  type PriceHistoryEntry,
  type PriceSnapshotSource,
  type ProductPriceHistoryResponse,
} from "./types";

const DAY_MS = 86_400_000;

export const priceHistoryQuerySchema = z.object({
  source: z.enum(PRICE_SNAPSHOT_SOURCES).optional(),
  includeExpired: z
    .union([z.boolean(), z.enum(["true", "false"])])
    .optional()
    .transform((value) => {
      if (value === undefined) return true;
      return typeof value === "boolean" ? value : value === "true";
    }),
  days: z.coerce.number().int().min(1).max(1825).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export type PriceHistoryQueryInput = {
  source?: PriceSnapshotSource;
  includeExpired?: boolean;
  days?: number;
  limit?: number;
};

export async function getProductPriceHistory(
  db: Database,
  params: {
    productId: string;
    viewer: TenantIdentity;
    source?: PriceSnapshotSource;
    includeExpired?: boolean;
    days?: number;
    limit?: number;
    now?: Date;
  },
): Promise<ProductPriceHistoryResponse> {
  const parsedProductId = z.uuid().safeParse(params.productId);
  if (!parsedProductId.success) {
    throw new CatalogError("PRODUCT_NOT_FOUND", "Produto não encontrado.", 404);
  }

  const now = params.now ?? new Date();
  const includeExpired = params.includeExpired ?? true;
  const limit = Math.min(Math.max(params.limit ?? 50, 1), 200);
  const cutoff =
    params.days !== undefined
      ? new Date(now.getTime() - params.days * DAY_MS)
      : undefined;

  const { product, rows } = await withTenant(
    params.viewer,
    "company:read",
    async (tx) => {
      const [foundProduct] = await tx
        .select({
          id: canonicalProducts.id,
          name: canonicalProducts.name,
          baseUnit: canonicalProducts.baseUnit,
        })
        .from(canonicalProducts)
        .where(eq(canonicalProducts.id, parsedProductId.data))
        .limit(1);

      if (!foundProduct) {
        throw new CatalogError(
          "PRODUCT_NOT_FOUND",
          "Produto não encontrado.",
          404,
        );
      }

      const conditions = [
        eq(productPriceSnapshots.productId, foundProduct.id),
        gt(productPriceSnapshots.retainUntil, now),
        or(
          and(
            eq(productPriceSnapshots.visibility, "PUBLIC"),
            eq(productPriceSnapshots.source, "PUBLIC_OFFER"),
          ),
          and(
            eq(productPriceSnapshots.visibility, "TENANT_PRIVATE"),
            eq(
              productPriceSnapshots.ownerOrganizationId,
              params.viewer.organizationId,
            ),
          ),
        ),
      ];

      if (params.source) {
        conditions.push(eq(productPriceSnapshots.source, params.source));
      }
      if (cutoff) {
        conditions.push(gte(productPriceSnapshots.observedAt, cutoff));
      }
      if (!includeExpired) {
        conditions.push(
          or(
            isNull(productPriceSnapshots.validUntil),
            gte(productPriceSnapshots.validUntil, now),
          ),
        );
      }

      const snapshotRows = await tx
        .select({
          id: productPriceSnapshots.id,
          productId: productPriceSnapshots.productId,
          supplierOrganizationId: productPriceSnapshots.supplierOrganizationId,
          source: productPriceSnapshots.source,
          visibility: productPriceSnapshots.visibility,
          offerId: productPriceSnapshots.offerId,
          quoteId: productPriceSnapshots.quoteId,
          purchaseOrderId: productPriceSnapshots.purchaseOrderId,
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
        })
        .from(productPriceSnapshots)
        .where(and(...conditions))
        .orderBy(
          desc(productPriceSnapshots.observedAt),
          desc(productPriceSnapshots.id),
        )
        .limit(limit);

      return { product: foundProduct, rows: snapshotRows };
    },
  );

  // Resolve supplier display names only for rows already authorized by tenant RLS.
  const supplierIds = Array.from(
    new Set(
      rows
        .map((row) => row.supplierOrganizationId)
        .filter((id): id is string => id !== null),
    ),
  );
  const supplierNameById = new Map<string, string>();
  if (supplierIds.length > 0) {
    const supplierRows = await db
      .select({
        id: organizations.id,
        tradeName: organizations.tradeName,
        legalName: organizations.legalName,
      })
      .from(organizations)
      .where(inArray(organizations.id, supplierIds));
    for (const supplier of supplierRows) {
      supplierNameById.set(
        supplier.id,
        supplier.tradeName?.trim() || supplier.legalName,
      );
    }
  }

  const entries: PriceHistoryEntry[] = rows.map((row) => {
    const packQuantity = Number(row.packQuantity);
    const quantity = Number(row.quantity);
    const expired = isSnapshotExpired(row.validUntil, now);
    const unavailableComponents = row.unavailableComponents ?? [];

    return {
      id: row.id,
      productId: row.productId ?? product.id,
      source: row.source,
      sourceLabel: PRICE_SNAPSHOT_SOURCE_LABELS[row.source],
      visibility: row.visibility,
      status: expired ? "EXPIRED" : "ACTIVE",
      isExpired: expired,
      currency: row.currency.trim(),
      unitPriceCents: row.unitPriceCents,
      normalizedUnitPriceCents: Number(row.normalizedUnitPriceCents),
      baseUnit: row.baseUnit,
      packUnit: row.packUnit,
      packQuantity,
      packLabel: formatPackLabel(row.packUnit, packQuantity, row.baseUnit),
      quantity,
      freightType: row.freightType,
      freightCents: row.freightCents,
      taxesIncluded: row.taxesIncluded,
      unavailableComponents,
      unavailableComponentLabels: labelUnavailableComponents(
        unavailableComponents,
      ),
      observedAt: row.observedAt.toISOString(),
      validUntil: row.validUntil ? row.validUntil.toISOString() : null,
      supplierOrganizationId: row.supplierOrganizationId,
      supplierName: row.supplierOrganizationId
        ? (supplierNameById.get(row.supplierOrganizationId) ?? null)
        : null,
      offerId: row.offerId,
      quoteId: row.quoteId,
      purchaseOrderId: row.purchaseOrderId,
    };
  });

  const summary = computePriceHistorySummary(product.baseUnit, entries);
  return {
    product,
    scope: "tenant",
    summary,
    entries,
  };
}

export async function purgeExpiredPriceSnapshots(
  db: Database,
  now: Date = new Date(),
): Promise<{ deletedCount: number }> {
  const deleted = await db
    .delete(productPriceSnapshots)
    .where(lte(productPriceSnapshots.retainUntil, now))
    .returning({ id: productPriceSnapshots.id });
  return { deletedCount: deleted.length };
}
